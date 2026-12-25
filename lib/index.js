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

  if (shouldStartHost) {
    const bindHost = validateBindHost(config.host || '127.0.0.1')
    const workspaceId = config.workspaceId || 'ws-default'
    const workspaceDir = path.resolve(config.workspaceDir || process.cwd())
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

  const ready = Promise.all([hostReadyPromise, clientReadyPromise]).then(([hostStatus, clientStatus]) => ({
    mode,
    hostStatus,
    clientStatus,
  }))

  const dispose = async () => {
    await Promise.all([
      hostService ? hostService.stop() : Promise.resolve(),
      clientBridge ? clientBridge.stop() : Promise.resolve(),
    ])
  }

  return { mode, hostService, clientBridge, ready, dispose }
}
