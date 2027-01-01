/**
 * Cordis DSH plugin entry for dsh-live-share (dual-mode: client | host | dual).
 *
 * Real Cordis 4 compatibility (P0-1):
 *  - `export const inject = []` (Cordis 4 treats keys of an object `inject` as REQUIRED services;
 *    there is no `{ optional: [...] }` syntax). Optional services are fetched dynamically via `ctx.get?.(...)`.
 *
 * Security & isolation invariants (B08 / INV-2 / AC-01):
 *  - Defaults safely to `mode = 'client'` and `autoStartHost = false`, so installing on Guest
 *    NEVER touches Guest `ctx.sessions`, `ctx.sessionController`, `ctx.agents`, or `ctx.webServer`.
 *  - Host service activates ONLY when explicitly configured (`mode: 'host'`, or `mode: 'dual'` with `autoStartHost: true`).
 *  - All servers/sockets/timers dispose cleanly inside `ctx.effect` cleanup so `dsh headless` exits with zero hanging handles.
 */
import os from 'node:os'
import path from 'node:path'
import { LiveShareHostService, createCordisWorkspaceRuntime } from '../src/host-service.js'
import { LiveShareClientBridge } from '../src/client-bridge.js'
import { validateBindHost } from '../src/security.js'

export const name = 'dsh-live-share'
export const inject = []
export const reusable = true

function registerCleanup(ctx, label, fn) {
  if (ctx && typeof ctx.effect === 'function') {
    ctx.effect(() => fn, label)
    return
  }
  if (ctx && typeof ctx.on === 'function') {
    ctx.on('dispose', fn)
  }
}

export function apply(ctx, config = {}) {
  const mode = config.mode || 'client'
  if (mode !== 'host' && mode !== 'client' && mode !== 'dual') {
    throw new Error(`Invalid dsh-live-share mode "${mode}"; expected "client", "host", or "dual".`)
  }

  const shouldStartHost = mode === 'host' || (mode === 'dual' && config.autoStartHost === true)
  const shouldStartClient = mode === 'client' || mode === 'dual'

  let hostService = null
  let clientBridge = null
  let hostReadyPromise = Promise.resolve(null)
  let clientReadyPromise = Promise.resolve(null)

  // P0-4: never default to process.cwd() (in Electron that is the install directory).
  // Prefer an explicit config path, then the user's first real DSH workspace, then home.
  const resolveInitialWorkspaceDir = (targetCtx) => {
    if (config.workspaceDir) return path.resolve(String(config.workspaceDir))
    try {
      const registry = targetCtx && typeof targetCtx.get === 'function' ? targetCtx.get('workspaceRegistry') : null
      const list = registry && typeof registry.list === 'function' ? registry.list() : null
      const first = Array.isArray(list) ? list.find((w) => w && typeof w.path === 'string' && w.path) : null
      if (first) return path.resolve(first.path)
    } catch { /* fall through */ }
    return path.resolve(os.homedir())
  }

  if (shouldStartHost) {
    const bindHost = validateBindHost(config.host || '127.0.0.1')
    const workspaceId = config.workspaceId || 'ws-default'
    const workspaceDir = resolveInitialWorkspaceDir(ctx)
    const workspaceName = config.workspaceName || path.basename(workspaceDir)
    const runtime = config.runtime || createCordisWorkspaceRuntime(ctx, workspaceId, {
      workspaceName,
      workspaceDir,
    })

    hostService = new LiveShareHostService({
      host: bindHost,
      port: config.port ?? 0,
      controlHost: '127.0.0.1',
      controlPort: config.controlPort === undefined ? 8931 : config.controlPort,
      workspaceId,
      workspaceName,
      workspaceDir,
      inboxSubdir: config.inboxSubdir || '.dsh-live-inbox',
      stateDir: config.stateDir,
      storePath: config.storePath,
      runtime,
      maxFileBytes: config.maxFileBytes,
      workspaceRegistry: (ctx && typeof ctx.get === 'function') ? ctx.get('workspaceRegistry') : null,
    })

    hostReadyPromise = hostService.start().catch((err) => {
      console.error(`[dsh-live-share] host service failed on ${bindHost}: ${err.message}`)
      return null
    })

    registerCleanup(ctx, 'dsh-live-share: host service', () => {
      return hostService.stop()
    })
  }

  if (shouldStartClient) {
    // INV-2: Client mode NEVER accesses ctx.sessions, ctx.sessionController, ctx.agents, or ctx.webServer.
    const defaultClientState = path.join(
      process.env.DSH_HOME || path.join(os.homedir(), '.dsh'),
      'live-share',
      'client-state.json',
    )
    clientBridge = new LiveShareClientBridge({
      listenPort: config.clientBridgePort === undefined ? 8932 : config.clientBridgePort,
      statePath: config.clientStatePath === undefined ? defaultClientState : config.clientStatePath,
      localAuthToken: config.localAuthToken === undefined ? (process.env.DSH_LIVE_SHARE_LOCAL_TOKEN || null) : config.localAuthToken,
      autoReconnect: config.autoReconnect !== false,
    })

    clientReadyPromise = clientBridge.start({ autoConnect: config.autoConnect !== false }).catch((err) => {
      console.error(`[dsh-live-share] client bridge failed on 127.0.0.1: ${err.message}`)
      return null
    })

    registerCleanup(ctx, 'dsh-live-share: client bridge', () => {
      return clientBridge.stop()
    })
  }

  // Register anonymous read-only status route on DSH webServer ONLY when Host service is active (B09 / HYDROGEN-03 / R2-P0-1).
  const safeGetOptional = (targetCtx, key) => {
    if (!targetCtx) return null
    if (typeof targetCtx.get === 'function') {
      try { return targetCtx.get(key) ?? null } catch { return null }
    }
    try { return targetCtx[key] ?? null } catch { return null }
  }

  if (shouldStartHost && hostService) {
    const mountWebServerRoute = (wsCtx) => {
      const webServer = safeGetOptional(wsCtx, 'webServer')
      if (!webServer || typeof webServer.register !== 'function') return undefined
      return webServer.register({
        kind: 'exact',
        path: '/live-share/status',
        auth: 'anonymous',
        handler: (_req, res) => {
          const st = hostService.getStatus()
          const body = JSON.stringify({
            ok: true,
            mode,
            listening: st.listening,
            killed: st.killed,
            protocolVersion: st.protocolVersion,
            workspaceId: st.workspaceId,
            activeSocketCount: st.activeSocketCount,
          })
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Length': Buffer.byteLength(body),
          })
          res.end(body)
        },
      })
    }

    const immediateWebServer = safeGetOptional(ctx, 'webServer')
    if (immediateWebServer && typeof immediateWebServer.register === 'function') {
      const disposeRoute = mountWebServerRoute(ctx)
      if (typeof disposeRoute === 'function') {
        registerCleanup(ctx, 'dsh-live-share: webServer status route', disposeRoute)
      }
    } else if (ctx && typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (wsCtx) => {
        const disposeRoute = mountWebServerRoute(wsCtx)
        if (typeof disposeRoute === 'function') {
          registerCleanup(wsCtx, 'dsh-live-share: webServer status route', disposeRoute)
        }
      })
    }
  }

  // Live runtime addresses (known only after servers bind their ports).
  const defaultHostFunctionUrl = 'http://127.0.0.1:8931/'
  const defaultClientUrl = 'http://127.0.0.1:8932/'
  let hostControlUrl = defaultHostFunctionUrl
  let clientBridgeUrl = defaultClientUrl

  const refreshUrls = () => {
    const hs = hostService && typeof hostService.getStatus === 'function' ? hostService.getStatus() : null
    if (hs && hs.controlUrl) hostControlUrl = String(hs.controlUrl)
    if (hs && hs.controlPort) hostControlUrl = 'http://127.0.0.1:' + hs.controlPort + '/'
    const cp = clientBridge && clientBridge.port ? clientBridge.port : (config.clientBridgePort === undefined ? 8932 : config.clientBridgePort)
    if (cp) clientBridgeUrl = 'http://127.0.0.1:' + cp + '/'
  }

  const ready = Promise.all([hostReadyPromise, clientReadyPromise]).then(([hostStatus, clientStatus]) => {
    refreshUrls()
    return {
      mode,
      hostStatus,
      clientStatus,
      hostControlUrl,
      clientBridgeUrl,
    }
  })

  // P0-2: expose real runtime mode + bound control URLs to the browser bundle via
  // the supported DSH webserver/index-inject table (structurally typed rows, no raw HTML).
  if (typeof ctx.on === 'function') {
    const disposeIndexInject = ctx.on('webserver/index-inject', (table) => {
      if (!Array.isArray(table)) return
      refreshUrls()
      table.push({ kind: 'global', name: '__DSH_LIVE_SHARE_MODE__', value: mode })
      table.push({ kind: 'global', name: '__DSH_LIVE_SHARE_CLIENT_URL__', value: clientBridgeUrl })
      table.push({ kind: 'global', name: '__DSH_LIVE_SHARE_HOST_URL__', value: hostControlUrl })
    })
    if (typeof disposeIndexInject === 'function') {
      registerCleanup(ctx, 'dsh-live-share: index-inject globals', disposeIndexInject)
    }
  }

  const dispose = async () => {
    await Promise.all([
      hostService ? hostService.stop() : Promise.resolve(),
      clientBridge ? clientBridge.stop() : Promise.resolve(),
    ])
  }

  return { mode, hostService, clientBridge, ready, dispose }
}
