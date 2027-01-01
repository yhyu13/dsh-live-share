import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

import * as plugin from '../lib/index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

function createMockCordisCtx({ trapGuestServices = false, workspaceDir = process.cwd() } = {}) {
  const cleanups = []
  const listeners = new Map()
  const routes = []
  const promptCalls = []
  const cancelCalls = []
  const agentFollowups = []

  // Real DSH 0.3.0-rc.4 SessionStore.list() takes 0 args and returns live Session objects
  // across ALL workspaces (with .id, .header.cwd, .seq, .deriveMessages()).
  const sessions = {
    list() {
      assert.equal(arguments.length, 0, 'sessions.list() must be called with 0 arguments per real DSH API')
      return [
        {
          id: 'cordis-ws-match',
          seq: 1,
          header: { cwd: workspaceDir, title: 'Workspace Native Session' },
          deriveMessages: () => [{ role: 'user', content: [{ type: 'text', text: 'Initial native turn' }] }],
        },
        {
          id: 'cordis-foreign-ws',
          seq: 5,
          header: { cwd: path.join(path.dirname(workspaceDir), 'other-private-workspace'), title: 'Foreign Private Session' },
          deriveMessages: () => [{ role: 'user', content: [{ type: 'text', text: 'SECRET FOREIGN DATA' }] }],
        },
      ]
    },
  }

  // Real DSH 0.3.0-rc.4 dsh-api-session-controller: SessionController.prompt(request, signal: AbortSignal) & cancel({ sessionId })
  const sessionController = {
    prompt(request, signal) {
      assert.ok(signal instanceof AbortSignal, 'SessionController.prompt 2nd arg MUST be AbortSignal (calls signal.throwIfAborted())')
      signal.throwIfAborted()
      assert.equal(typeof request.requestId, 'string')
      assert.ok(request.requestId.length > 0, 'SessionPromptRequest.requestId MUST be a non-empty string')
      promptCalls.push({ request, signal })
      return Promise.resolve({ text: `DSH Controller replied: ${request.content[0]?.text || ''}` })
    },
    cancel(request) {
      assert.ok(request && typeof request.sessionId === 'string', 'sessionController.cancel expects { sessionId }')
      cancelCalls.push(request)
      return { accepted: true }
    },
  }

  // Real DSH 0.3.0-rc.4 dsh-agent: followup(userMessage), steer(userMessage), cancel(cause, { keepInbox })
  const agents = {
    get(sessionId) {
      return {
        id: sessionId,
        followup(msg) {
          agentFollowups.push({ sessionId, msg })
          return Promise.resolve()
        },
        cancel() {},
      }
    },
  }

  const webServer = {
    register(route) {
      routes.push(route)
      return () => {
        const idx = routes.indexOf(route)
        if (idx >= 0) routes.splice(idx, 1)
      }
    },
  }

  let trapHits = 0
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {
        const arr = listeners.get(event) || []
        const i = arr.indexOf(fn)
        if (i >= 0) arr.splice(i, 1)
      }
    },
    emit(event, ...args) {
      for (const fn of listeners.get(event) || []) {
        fn(...args)
      }
    },
    get(serviceName) {
      if (trapGuestServices) {
        trapHits++
        throw new Error(`INV-2 VIOLATION: Client mode accessed forbidden Guest service "${serviceName}"`)
      }
      if (serviceName === 'sessions') return sessions
      if (serviceName === 'sessionController') return sessionController
      if (serviceName === 'agents') return agents
      if (serviceName === 'webServer') return webServer
      return null
    },
    async disposeAll() {
      for (const fn of cleanups.splice(0)) {
        await fn()
      }
    },
    _routes: routes,
    _promptCalls: promptCalls,
    _cancelCalls: cancelCalls,
    _agentFollowups: agentFollowups,
    get _trapHits() { return trapHits },
  }

  if (trapGuestServices) {
    for (const key of ['sessions', 'sessionQuery', 'sessionController', 'agents', 'tools', 'conversation', 'webServer']) {
      Object.defineProperty(ctx, key, {
        get() {
          trapHits++
          throw new Error(`INV-2 VIOLATION: Client mode touched ctx.${key}`)
        },
      })
    }
  }

  return ctx
}

describe('Cordis DSH Plugin Packaging, Real-DSH 0.3.0-rc.4 Compatibility & Isolation Tests', () => {
  it('package.json & cordis.patch.yml satisfy DSH ESM, safe client default, UI inject & zero-dependency contract (B08)', async () => {
    const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'))
    assert.equal(pkg.name, 'dsh-live-share')
    assert.equal(pkg.type, 'module')
    assert.equal(pkg.main, 'lib/index.js')
    assert.equal(pkg.exports['.'], './lib/index.js')
    assert.equal(pkg.exports['./client'], './lib/client.js')
    assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
    assert.deepEqual(pkg.dsh?.client?.inject, [
      '@deepseek-ai/dsh-client-ui-layout',
      '@deepseek-ai/dsh-client-ui-sidebar',
      '@deepseek-ai/dsh-client-ui-sidebar-right',
      '@deepseek-ai/dsh-client-ui-settings',
    ])
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0, 'ZERO third-party npm dependencies')

    const patchYml = await fs.readFile(path.join(ROOT, 'cordis.patch.yml'), 'utf8')
    assert.ok(patchYml.includes('id: dsh-live-share'))
    assert.ok(patchYml.includes('mode: client'), 'cordis.patch.yml MUST default safely to mode: client (B08)')
    assert.ok(patchYml.includes('autoStartHost: false'))
  })

  it('lib/index.js uses Cordis 4 compatible inject=[] (P0-1) and defaults to isolated client mode touching ZERO Guest services (B08/AC-01)', async () => {
    // P0-1: Cordis 4 rejects `{ optional: [...] }` as waiting for a service literally named "optional"!
    assert.ok(Array.isArray(plugin.inject), 'export const inject MUST be an array for Cordis 4')
    assert.equal('optional' in plugin.inject, false)
    assert.deepEqual(plugin.inject, [])
    assert.equal(plugin.name, 'dsh-live-share')
    assert.equal(typeof plugin.apply, 'function')

    // Default config (no mode passed) MUST default to client mode & touch ZERO Guest services!
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dshls-client-def-'))
    try {
      const trappedGuestCtx = createMockCordisCtx({ trapGuestServices: true, workspaceDir: tmpDir })
      const handle = plugin.apply(trappedGuestCtx, {
        clientBridgePort: 0,
        clientStatePath: path.join(tmpDir, 'state.json'),
        autoConnect: false,
      })
      const { mode, clientStatus } = await handle.ready
      assert.equal(mode, 'client')
      assert.ok(clientStatus && clientStatus.port > 0)
      assert.equal(handle.hostService, null)
      assert.equal(trappedGuestCtx._trapHits, 0, 'Default/client mode touched ZERO Guest local services')
      await trappedGuestCtx.disposeAll()
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('lib/index.js host/dual modes match real DSH 0.3.0-rc.4 APIs, filter foreign workspaces, bridge prompt/cancel/events, and register anonymous webServer route (B07/P0-2/B09)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dshls-cordis-host-'))
    const wsDir = path.join(tmpDir, 'shared-workspace')
    const stateDir = path.join(tmpDir, 'host-state')
    await fs.mkdir(wsDir, { recursive: true })
    try {
      const ctx = createMockCordisCtx({ trapGuestServices: false, workspaceDir: wsDir })

      assert.throws(() => plugin.apply(ctx, {
        mode: 'host',
        host: '0.0.0.0',
        workspaceDir: wsDir,
        stateDir,
      }), /0\.0\.0\.0|wildcard|concrete|bind/i)

      const dual = plugin.apply(ctx, {
        mode: 'dual',
        autoStartHost: true,
        host: '127.0.0.1',
        port: 0,
        controlPort: 0,
        clientBridgePort: 0,
        clientStatePath: path.join(tmpDir, 'client-state.json'),
        workspaceDir: wsDir,
        stateDir,
        autoConnect: false,
      })
      const { hostStatus, clientStatus } = await dual.ready
      assert.equal(hostStatus.listening, true)
      assert.equal(hostStatus.host, '127.0.0.1')
      assert.ok(hostStatus.port > 0)
      assert.ok(clientStatus.port > 0)

      // B09: webServer route MUST declare auth: 'anonymous' so DSH webserver doesn't return 503
      const statusRoute = ctx._routes.find((r) => r.path === '/live-share/status')
      assert.ok(statusRoute, 'registered /live-share/status')
      assert.equal(statusRoute.auth, 'anonymous')

      // B07 / P0-2: Real sessions.list() filtered strictly by workspace cwd (foreign workspace excluded!)
      const listed = dual.hostService.runtime.listSessions()
      assert.ok(listed.some((s) => s.sessionId === 'cordis-ws-match'), 'shared workspace session discovered')
      assert.ok(!listed.some((s) => s.sessionId === 'cordis-foreign-ws'), 'foreign workspace session MUST NOT leak')

      // Initial messages mirrored without calling snapshotEvents()
      const initialPage = dual.hostService.runtime.getEventsAfter('cordis-ws-match', 0, 50)
      assert.equal(initialPage.events.length, 1)
      assert.equal(initialPage.events[0].text, 'Initial native turn')

      // Actually exercise submitPrompt -> verifies real sessionController.prompt(request, signal)
      const promptOut = await dual.hostService.runtime.submitPrompt('cordis-ws-match', {
        text: 'Run real controller prompt',
        provenance: 'Guest',
        clientMsgId: 'cordis-msg-001',
      })
      await promptOut.execPromise
      assert.equal(ctx._promptCalls.length, 1)
      assert.equal(ctx._promptCalls[0].request.sessionId, 'cordis-ws-match')
      assert.equal(ctx._promptCalls[0].request.requestId, 'cordis-msg-001')

      // Actually exercise cancelSession -> verifies real sessionController.cancel({ sessionId })
      const cancelOut = dual.hostService.runtime.cancelSession('cordis-ws-match', { provenance: 'Guest' })
      assert.equal(cancelOut.accepted, true)
      assert.equal(ctx._cancelCalls.length, 1)
      assert.equal(ctx._cancelCalls[0].sessionId, 'cordis-ws-match')

      // Verify Host-originated 2-arg session/event(session, event), internal-event filtering,
      // and real { frame, agent } agent/assistant-stream projection (R2-P0-2 & R2-P0-3)!
      const liveEvents = []
      const liveChunks = []
      dual.hostService.runtime.on('session/event', (e) => liveEvents.push(e))
      dual.hostService.runtime.on('assistant/live-chunk', (c) => liveChunks.push(c))

      ctx.emit('agent/assistant-stream', {
        frame: { kind: 'chunk', chunk: { text: 'Host live stream chunk' } },
        agent: { session: { id: 'cordis-ws-match' } },
      })
      // Internal log-only DSH events MUST be filtered out!
      const nativeSession = { id: 'cordis-ws-match', header: { meta: { cwd: wsDir } } }
      ctx.emit('session/event', nativeSession, { type: 'request/header', data: {} })
      ctx.emit('session/event', nativeSession, { type: 'turn/start', data: {} })
      ctx.emit('session/event', nativeSession, { type: 'agent/inbox/enqueue', data: {} })
      // Real DSH 2-arg user/message with data.content array MUST project cleanly!
      ctx.emit('session/event', nativeSession, {
        type: 'user/message',
        data: { content: [{ type: 'text', text: 'Host local typed prompt' }], source: { rpcId: 'host-rpc-001' } },
      })
      assert.equal(liveChunks.length, 1)
      assert.equal(liveChunks[0].delta, 'Host live stream chunk')
      assert.equal(liveEvents.length, 1, 'internal log-only DSH events filtered out')
      assert.equal(liveEvents[0].event.text, 'Host local typed prompt')
      assert.equal(liveEvents[0].event.role, 'user')

      await ctx.disposeAll()
      assert.equal(dual.hostService.listening, false)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('R2-P0-1: strict Cordis 4 Proxy ctx (throws on direct ctx[prop] without inject) boots & disposes cleanly with zero crashes', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dshls-cordis4-proxy-'))
    const wsDir = path.join(tmpDir, 'ws')
    const stateDir = path.join(tmpDir, 'state')
    await fs.mkdir(wsDir, { recursive: true })
    try {
      const cleanups = []
      const listeners = new Map()
      const rawCtx = {
        effect(fn) {
          const cleanup = fn()
          if (typeof cleanup === 'function') cleanups.push(cleanup)
        },
        on(event, fn) {
          if (!listeners.has(event)) listeners.set(event, [])
          listeners.get(event).push(fn)
          return () => {}
        },
        get(serviceName) {
          // Real Cordis 4 returns undefined for absent optional services (e.g. sessionQuery, webServer)
          if (serviceName === 'sessions') {
            return { list: () => [{ id: 'proxy-s1', header: { meta: { cwd: wsDir }, title: 'Proxy Session' } }] }
          }
          return undefined
        },
        inject(_deps, _cb) {},
      }
      const strictCordis4Proxy = new Proxy(rawCtx, {
        get(target, prop, receiver) {
          if (prop in target) return Reflect.get(target, prop, receiver)
          throw new Error(`cannot get property "${String(prop)}" without inject`)
        },
      })

      const handle = plugin.apply(strictCordis4Proxy, {
        mode: 'host',
        host: '127.0.0.1',
        port: 0,
        controlPort: 0,
        workspaceDir: wsDir,
        stateDir,
      })
      const { hostStatus } = await handle.ready
      assert.equal(hostStatus.listening, true)
      assert.ok(handle.hostService.runtime.listSessions().some((s) => s.sessionId === 'proxy-s1'))
      for (const fn of cleanups) await fn()
      assert.equal(handle.hostService.listening, false)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('R3-P0-1 & R3-P1-1: late-mounting agents/sessionController after T=0 drive real DSH UserMessage + plain JSON source, dedup Guest echoes, and filter system prompts', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dshls-late-mount-'))
    const wsDir = path.join(tmpDir, 'ws')
    const stateDir = path.join(tmpDir, 'state')
    await fs.mkdir(wsDir, { recursive: true })
    try {
      const cleanups = []
      const listeners = new Map()
      let mountedAgents = null
      let mountedController = null
      const agentFollowups = []
      const controllerPrompts = []

      const ctx = {
        effect(fn) {
          const c = fn()
          if (typeof c === 'function') cleanups.push(c)
        },
        on(ev, fn) {
          if (!listeners.has(ev)) listeners.set(ev, [])
          listeners.get(ev).push(fn)
          return () => {}
        },
        emit(ev, ...args) {
          for (const fn of listeners.get(ev) || []) fn(...args)
        },
        get(key) {
          if (key === 'sessions') {
            return {
              list: () => [{
                id: 'late-s1',
                header: { meta: { cwd: wsDir }, title: 'Late Mount Session' },
                deriveMessages: () => [
                  { role: 'system', content: [{ type: 'text', text: '8KB RAW SYSTEM PROMPT' }] },
                  { role: 'user', content: [{ type: 'text', text: '<system-reminder>hidden</system-reminder>Visible greeting' }] },
                ],
              }],
            }
          }
          if (key === 'agents') return mountedAgents
          if (key === 'sessionController') return mountedController
          return undefined
        },
        inject() {},
      }

      // Mount at T=0 when BOTH agents and sessionController are STILL null!
      const handle = plugin.apply(ctx, {
        mode: 'host',
        host: '127.0.0.1',
        port: 0,
        controlPort: 0,
        workspaceDir: wsDir,
        stateDir,
      })
      await handle.ready

      // R3-P1-1: System message filtered & <system-reminder> stripped from initial history!
      const initEvs = handle.hostService.runtime.getEventsAfter('late-s1', 0, 50).events
      assert.equal(initEvs.length, 1)
      assert.equal(initEvs[0].text, 'Visible greeting')

      // Now mount agents AFTER T=0 -> submitPrompt MUST lazily discover agents and pass exact DSH UserMessage!
      mountedAgents = {
        get(sid) {
          return {
            id: sid,
            followup(msg) {
              agentFollowups.push({ sid, msg })
              // Simulate live Agent echoing the user/message back via 2-arg session/event -> must dedup!
              ctx.emit('session/event', { id: sid, header: { meta: { cwd: wsDir } } }, {
                type: 'user/message',
                data: { content: msg.content },
              })
              // Simulate raw system/message -> must be filtered out!
              ctx.emit('session/event', { id: sid, header: { meta: { cwd: wsDir } } }, {
                type: 'system/message',
                data: { content: [{ type: 'text', text: 'INTERNAL SYSTEM BLOCK' }] },
              })
              return Promise.resolve()
            },
          }
        },
      }

      const out1 = await handle.hostService.runtime.submitPrompt('late-s1', {
        text: 'Drive late-mounted agent',
        provenance: 'Guest',
        clientMsgId: 'late-msg-001',
        attachments: [{ id: 'att1', safeOriginalName: 'notes.txt', relativePath: '.dsh-live-inbox/late-s1/notes.txt', mimeType: 'text/plain' }],
      })
      await out1.execPromise

      assert.equal(agentFollowups.length, 1, 'late-mounted agent.followup MUST be called (not [Host Echo])')
      const sentMsg = agentFollowups[0].msg
      assert.equal(typeof sentMsg.id, 'string')
      assert.equal(sentMsg.role, 'user')
      assert.deepEqual(sentMsg.source, { kind: 'user' })
      assert.equal(sentMsg.content.length, 1)
      assert.equal(sentMsg.content[0].type, 'text')
      assert.ok(sentMsg.content[0].text.includes('Drive late-mounted agent'))
      assert.ok(sentMsg.content[0].text.includes('notes.txt'))

      // Verify Guest user turn NOT duplicated by live Agent echo, and system/message filtered!
      const afterAgentEvs = handle.hostService.runtime.getEventsAfter('late-s1', 0, 50).events
      assert.equal(afterAgentEvs.filter((e) => e.role === 'user').length, 2, 'initial + 1 deduped Guest turn')
      assert.equal(afterAgentEvs.some((e) => e.text.includes('INTERNAL SYSTEM BLOCK')), false)

      // Now mount sessionController AFTER T=0 -> verify AbortSignal (throwIfAborted), string requestId,
      // mode: 'queue' & 'steer', and async rejection safety (ZERO UnhandledPromiseRejection in Node 22!)
      let unhandledCount = 0
      const onUnhandled = () => { unhandledCount += 1 }
      process.on('unhandledRejection', onUnhandled)
      try {
        mountedController = {
          prompt(req, signal) {
            assert.ok(signal instanceof AbortSignal, 'real SessionController.prompt requires AbortSignal')
            signal.throwIfAborted()
            assert.equal(typeof req.requestId, 'string')
            assert.ok(req.requestId.length > 0)
            controllerPrompts.push({ req, signal })
            if (req.requestId === 'late-msg-reject') {
              return Promise.reject(new Error('Simulated RemoteError async rejection'))
            }
            return Promise.resolve({ text: 'Controller OK' })
          },
        }
        const out2 = await handle.hostService.runtime.submitPrompt('late-s1', {
          text: 'Drive late-mounted controller',
          provenance: 'Guest',
          clientMsgId: 'late-msg-002',
        })
        await out2.execPromise
        assert.equal(controllerPrompts.length, 1)
        assert.equal(controllerPrompts[0].req.mode, 'queue')
        assert.equal(controllerPrompts[0].req.requestId, 'late-msg-002')
        assert.ok(controllerPrompts[0].signal instanceof AbortSignal)

        // mode: 'steer' + attachment-only text block (empty text)
        const out3 = await handle.hostService.runtime.submitPrompt('late-s1', {
          text: '',
          deliveryMode: 'steer',
          provenance: 'Guest',
          clientMsgId: 'late-msg-steer',
          attachments: [{ id: 'att2', safeOriginalName: 'diagram.png', relativePath: '.dsh-live-inbox/late-s1/diagram.png', mimeType: 'image/png' }],
        })
        await out3.execPromise
        assert.equal(controllerPrompts[1].req.mode, 'steer')
        assert.equal(controllerPrompts[1].req.content[0].type, 'text')
        assert.ok(controllerPrompts[1].req.content[0].text.includes('diagram.png'))

        // Async rejection from real sessionController.prompt MUST NOT throw unhandled rejection; records assistant_error!
        const outReject = await handle.hostService.runtime.submitPrompt('late-s1', {
          text: 'Trigger async controller rejection',
          provenance: 'Guest',
          clientMsgId: 'late-msg-reject',
        })
        // Deliberately DO NOT await outReject.execPromise first to prove zero UnhandledPromiseRejection!
        await new Promise((r) => setTimeout(r, 30))
        await outReject.execPromise
        const evsAfterReject = handle.hostService.runtime.getEventsAfter('late-s1', 0, 100).events
        assert.ok(evsAfterReject.some((e) => e.kind === 'assistant_error' && e.text.includes('Simulated RemoteError async rejection')))

        // Async rejection from agent.followup when sessionController absent MUST also record assistant_error safely!
        mountedController = null
        mountedAgents = {
          get(sid) {
            return {
              id: sid,
              followup() { return Promise.reject(new Error('Simulated Agent async rejection')) },
            }
          },
        }
        const outAgentReject = await handle.hostService.runtime.submitPrompt('late-s1', {
          text: 'Trigger async agent rejection',
          provenance: 'Guest',
          clientMsgId: 'late-agent-reject',
        })
        await new Promise((r) => setTimeout(r, 30))
        await outAgentReject.execPromise
        const evsAfterAgentReject = handle.hostService.runtime.getEventsAfter('late-s1', 0, 100).events
        assert.ok(evsAfterAgentReject.some((e) => e.kind === 'assistant_error' && e.text.includes('Simulated Agent async rejection')))
        assert.equal(unhandledCount, 0, 'ZERO UnhandledPromiseRejection events on async prompt errors')
      } finally {
        process.off('unhandledRejection', onUnhandled)
      }

      for (const fn of cleanups) await fn()
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('lib/client.js mounts sessionless sidebar.panellist + main Guest entry, hides HostControl in client mode, and injects ONLY slots (B08/INV-2)', async () => {
    const clientSource = await fs.readFile(path.join(ROOT, 'lib', 'client.js'), 'utf8')

    function runClientBundle(extraWindowProps = {}) {
      let loadedModule = null
      const sandboxWindow = {
        ...extraWindowProps,
        __ModuleLoader__: {
          load(mod) { loadedModule = mod },
        },
      }
      vm.runInNewContext(clientSource, { window: sandboxWindow })
      assert.ok(loadedModule, 'lib/client.js registered module via __ModuleLoader__.load')
      assert.equal(loadedModule.id, 'dsh-live-share')
      const fakeReact = {
        createElement(tag, props, ...children) { return { tag, props, children } },
      }
      const pluginDef = loadedModule.factory((modName) => {
        if (modName === 'react') return fakeReact
        throw new Error(`Unexpected require in lib/client.js: ${modName}`)
      })
      return pluginDef
    }

    // 1. Default Guest client mode (no sidebarRightTabs present -> still mounts cleanly in sidebar.panellist + main!)
    const guestDef = runClientBundle()
    assert.deepEqual([...guestDef.inject], ['slots'])
    assert.ok(!guestDef.inject.includes('sessions'))
    assert.ok(!guestDef.inject.includes('conversation'))
    assert.ok(!guestDef.inject.includes('agents'))

    const guestSlots = []
    const guestCtx = {
      effect(fn) { fn() },
      slots: {
        inject(_slotName, factory) { factory() },
        register(meta, Component) { guestSlots.push({ meta, Component }); return () => {} },
      },
    }
    for (const forbidden of ['sessions', 'conversation', 'agents', 'tools']) {
      Object.defineProperty(guestCtx, forbidden, {
        get() { throw new Error(`INV-2 VIOLATION: client.js accessed ${forbidden}`) },
      })
    }
    guestDef.apply(guestCtx)

    assert.ok(guestSlots.some((s) => s.meta.name === 'sidebar.panellist' && s.meta.id === 'dsh-live-share'), 'sessionless sidebar.panellist entry mounted')
    const mainSlot = guestSlots.find((s) => s.meta.name === 'main' && s.meta.key === 'dsh-live-share')
    assert.ok(mainSlot, 'sessionless main panel mounted')
    const iframe = mainSlot.Component().children[0]
    assert.equal(iframe.tag, 'iframe')
    assert.ok(iframe.props.src.startsWith('http://127.0.0.1:'))
    assert.ok(!guestSlots.some((s) => s.meta.name === 'settings.section'), 'HostControlSection MUST be hidden in Guest client mode')

    // 2. Host mode shows HostControlSection in settings.section
    const hostDef = runClientBundle({ __DSH_LIVE_SHARE_MODE__: 'host' })
    const hostSlots = []
    hostDef.apply({
      effect(fn) { fn() },
      slots: {
        inject(_slotName, factory) { factory() },
        register(meta, Component) { hostSlots.push({ meta, Component }); return () => {} },
      },
    })
    assert.ok(hostSlots.some((s) => s.meta.name === 'settings.section' && s.meta.id === 'dsh-live-share-host-control'))
  })
})
