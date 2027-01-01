import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createCordisWorkspaceRuntime } from '../src/host-service.js'
import { loadOrCreatePersistentCert } from '../src/host-service.js'
import * as security from '../src/security.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function fakeCtx({ services = {}, listeners = [] } = {}) {
  const effects = []
  const ctx = {
    get(name) { return services[name] || null },
    on(name, fn) { listeners.push({ name, fn }); return () => {} },
    effect(fn) { effects.push(fn) },
    _effects: effects,
    _listeners: listeners,
    _services: services,
  }
  return ctx
}

function pngBytes() {
  // Minimal valid PNG (1x1 red pixel) — magic bytes + IHDR/IDAT/IEND.
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.from('0000000d4948445200000001000000010802000000907773de', 'hex')
  const idat = Buffer.from('0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082', 'hex')
  return Buffer.concat([sig, ihdr, idat])
}

describe('v1.0.1 real DSH adapter P0 regressions', () => {
  it('P0-1: async sessionQuery.listSessions + lazy readSession hydration (never waking an agent)', async () => {
    const workspaceDir = 'C:/ws'
    const listeners = []
    const native = (id, cwd) => ({ id, header: { id, cwd, title: id }, deriveMessages: () => [] })
    const sessionQuery = {
      listSessions() { return Promise.resolve([{ id: 'cold-1', header: { id: 'cold-1', cwd: workspaceDir, title: 'Cold One' }, live: false, persisted: true }, { id: 'foreign-1', header: { id: 'foreign-1', cwd: 'C:/other', title: 'Foreign' }, live: false, persisted: true }]) },
      async readSession(id) {
        if (id !== 'cold-1') throw new Error('unexpected read ' + id)
        return { session: { id }, inheritedEventCount: 0, events: [{ type: 'user/message', seq: 1, time: 1, data: { content: [{ type: 'text', text: 'hello from the past' }] } }, { type: 'assistant/message', seq: 2, time: 2, data: { message: { content: [{ type: 'text', text: 'cold reply' }] } } }] }
      },
    }
    const ctx = fakeCtx({ services: { sessionQuery }, listeners })
    const runtime = createCordisWorkspaceRuntime(ctx, 'ws', { workspaceName: 'WS', workspaceDir })
    // listSessions() must not throw or drop async results
    await runtime.refreshSessions()
    const ids = runtime.listSessions().map((s) => s.sessionId)
    assert.ok(ids.includes('cold-1'), 'cold session discovered asynchronously')
    assert.ok(!ids.includes('foreign-1'), 'other workspace session must not leak')
    const cold = runtime.getSession('cold-1')
    assert.equal(cold.cold, true, 'cold session marked for lazy hydration')
    await runtime.hydrateSession('cold-1')
    const page = runtime.getEventsAfter('cold-1', 0, 50)
    assert.equal(page.events.length, 2)
    assert.equal(page.events[0].text, 'hello from the past')
    assert.equal(page.events[1].text, 'cold reply')
  })

  it('P0-2: sidebar.panellist injects SVG icon component receiving { size, active } and index-inject globals are pushed', async () => {
    const clientSource = await (await import('node:fs/promises')).readFile(path.join(ROOT, 'lib', 'client.js'), 'utf8')
    assert.ok(clientSource.includes("var SidebarNavEntry = function (props)"))
    assert.ok(clientSource.includes("h('svg'"))
    assert.ok(clientSource.includes('props.size') && clientSource.includes('props.active'))
    assert.ok(!clientSource.includes("h('span', { title:"), 'plain text span must be gone')

    const listeners = []
    const webServer = { register: () => () => {} }
    const ctx = fakeCtx({ services: { webServer }, listeners })
    const plugin = await import('../lib/index.js')
    const handle = plugin.apply(ctx, { mode: 'host', host: '127.0.0.1', port: 0, controlPort: null, workspaceDir: ROOT })
    try {
      await handle.ready
      const inject = listeners.find((l) => l.name === 'webserver/index-inject')
      assert.ok(inject, 'webserver/index-inject listener registered')
      const table = []
      inject.fn(table) // first arg is table; second peer optional for our push
      const names = table.filter((r) => r.kind === 'global').map((r) => r.name)
      assert.ok(names.includes('__DSH_LIVE_SHARE_MODE__'))
      assert.ok(names.includes('__DSH_LIVE_SHARE_CLIENT_URL__'))
      assert.ok(names.includes('__DSH_LIVE_SHARE_HOST_URL__'))
      const modeRow = table.find((r) => r.name === '__DSH_LIVE_SHARE_MODE__')
      assert.equal(modeRow.value, 'host')
    } finally {
      await handle.dispose()
    }
  })

  it('P0-3: guest image prompt is submitted as encoded image content and native image events project to attachments', async () => {
    const workspaceDir = 'C:/ws'
    const actual = pngBytes()
    const saved = []
    const sessionController = {
      async prompt(request) {
        const hasImage = request.content.some((p) => p.type === 'image')
        assert.ok(hasImage, 'sessionController.prompt must receive a real image content part, not text-only')
        saved.push(request)
        return { accepted: true }
      },
      async create() { return { sessionId: 'sess-x' } },
      cancel() { return { accepted: true } },
    }
    const attachments = {
      async saveImage(input) {
        assert.equal(input.mediaType, 'image/png')
        return { attachmentId: 'att_native_1', mediaType: 'image/png', bytes: input.data.byteLength, width: 1, height: 1, name: input.name }
      },
      imageLimits: { maxImageBytes: 10_000_000, maxImagesPerMessage: 10, maxMessageImageBytes: 10_000_000, maxImagePixels: 25_000_000, maxImageDimension: 8192, mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
    }
    const listeners = []
    const ctx = fakeCtx({ services: { sessionController, attachments }, listeners })
    const runtime = createCordisWorkspaceRuntime(ctx, 'ws', { workspaceName: 'WS', workspaceDir })
    runtime.createSession({ sessionId: 'sess-1', title: 'S1' })
    runtime.registerAttachment('sess-1', {
      id: 'att_guest_1',
      safeOriginalName: 'pic.png',
      mimeType: 'image/png',
      detectedKind: 'png',
      filePath: path.join(ROOT, 'package.json'),
      buffer: actual,
    })
    const result = await runtime.submitPrompt('sess-1', {
      text: 'look at this image',
      provenance: 'Guest',
      deviceId: 'dev-1',
      deviceName: 'Guest',
      clientMsgId: 'msg-12345678',
      attachments: [{ id: 'att_guest_1', safeOriginalName: 'pic.png', mimeType: 'image/png' }],
    })
    await result.execPromise
    assert.equal(saved.length, 1)
    const imagePart = saved[0].content.find((p) => p.type === 'image')
    assert.ok(imagePart, 'an image part must be present')
    assert.ok(imagePart.attachment || imagePart.data, 'image must be attachment ref or encoded data')

    // Host -> Guest: native assistant event carrying image block projects to attachments
    const onEvent = listeners.find((l) => l.name === 'session/event')
    onEvent.fn({ id: 'sess-1' }, {
      type: 'assistant/message',
      seq: 9,
      data: { message: { content: [{ type: 'text', text: 'here is your pic' }, { type: 'image', attachment: { attachmentId: 'att_native_1', mediaType: 'image/png', bytes: actual.byteLength, width: 1, height: 1, name: 'pic.png' } }] } },
    })
    const page = runtime.getEventsAfter('sess-1', 0, 50)
    const imgEvt = page.events.find((e) => e.text === 'here is your pic')
    assert.ok(imgEvt, 'assistant image event projected')
    assert.ok(Array.isArray(imgEvt.attachments) && imgEvt.attachments[0].id === 'att_native_1')
    assert.ok(imgEvt.attachments[0].mimeType === 'image/png')
  })

  it('P0-4: createSessionWithinDsh creates a real session via sessionController.create and filters workspace', async () => {
    const created = []
    const sessionController = {
      async create(req) { created.push(req); return { sessionId: 'sess-real-created' } },
      cancel() { return { accepted: true } },
    }
    const ctx = fakeCtx({ services: { sessionController } })
    const runtime = createCordisWorkspaceRuntime(ctx, 'ws', { workspaceName: 'WS', workspaceDir: ROOT })
    const s = await runtime.createSessionWithinDsh({ title: 'My Session' })
    assert.equal(created[0].cwd, ROOT)
    assert.equal(s.sessionId, 'sess-real-created')
    assert.ok(runtime.getSession('sess-real-created'))
  })

  it('P0-5: persistent cert covers multiple SANs and survives host switch (same fingerprint)', async () => {
    const os = await import('node:os')
    const fs = await import('node:fs')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dshls-cert-'))
    const certPath = path.join(dir, 'tls-cert.json')
    try {
      const a = loadOrCreatePersistentCert({ certPath, hostIp: '192.168.1.10', extraSans: ['IP:100.64.0.10', 'IP:192.168.1.10'] })
      const b = loadOrCreatePersistentCert({ certPath, hostIp: '100.64.0.10', extraSans: ['IP:100.64.0.10', 'IP:192.168.1.10'] })
      assert.equal(a.fingerprintSha256, b.fingerprintSha256, 'switching between enumerated SAN IPs must not rotate cert')
      const x509 = new crypto.X509Certificate(a.certPem)
      assert.ok(x509.checkIP('192.168.1.10'))
      assert.ok(x509.checkIP('100.64.0.10'))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('P0-5: createPairing refuses an unbound local LAN IP instead of issuing an unreachable pairing string', async (t) => {
    const { LiveShareHostService } = await import('../src/host-service.js')
    const { listCandidateInterfaces } = await import('../src/security.js')
    const os = await import('node:os')
    const fs = await import('node:fs')
    const lan = listCandidateInterfaces().find((c) => c.kind === 'lan' && c.address !== '127.0.0.1')
    if (!lan) return t.skip('no non-loopback LAN interface on this machine')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dshls-pair-'))
    const host = new LiveShareHostService({ host: '127.0.0.1', port: 0, controlPort: null, workspaceId: 'ws', workspaceDir: ROOT, stateDir: dir })
    await host.start()
    try {
      assert.throws(() => host.createPairing({ advertiseHost: lan.address }), (e) => e.code === 'PAIRING_HOST_NOT_BOUND')
    } finally {
      await host.stop()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
