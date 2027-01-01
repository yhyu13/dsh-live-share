import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  LiveShareHostService,
  InMemoryWorkspaceRuntime,
} from '../src/host-service.js'
import {
  LiveShareClientBridge,
  connectPinnedTls,
} from '../src/client-bridge.js'
import {
  PROTOCOL_VERSION,
  encodeWsFrame,
  WS_OPCODE,
} from '../src/protocol.js'
import {
  generateSelfSignedCert,
  createPairingString,
} from '../src/security.js'

function buildMinimalPng(width, height, extraPaddingBytes = 0) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    crcTable[n] = c >>> 0
  }
  const crc32 = (buf) => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii')
    const lenBuf = Buffer.alloc(4)
    lenBuf.writeUInt32BE(data.length, 0)
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const idatPayload = extraPaddingBytes > 0 ? Buffer.alloc(extraPaddingBytes, 0x41) : Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idatPayload), chunk('IEND', Buffer.alloc(0))])
}

async function waitFor(predicate, { timeoutMs = 4000, intervalMs = 20, label = 'condition' } = {}) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const val = await predicate()
    if (val) return val
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`)
}

function httpLocalReq(port, method, reqPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8'))
    const reqHeaders = { ...headers }
    if (payload && !reqHeaders['Content-Type'] && !Buffer.isBuffer(body) && typeof body !== 'string') {
      reqHeaders['Content-Type'] = 'application/json; charset=utf-8'
    }
    if (payload) reqHeaders['Content-Length'] = String(payload.length)
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers: reqHeaders,
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const buf = Buffer.concat(chunks)
        let json = null
        try { json = JSON.parse(buf.toString('utf8')) } catch {}
        resolve({ status: res.statusCode, headers: res.headers, body: buf, text: buf.toString('utf8'), json })
      })
    })
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

function httpLocalGet(port, reqPath, headers = {}) {
  return httpLocalReq(port, 'GET', reqPath, { headers })
}

describe('dsh-live-share Dual-Peer HTTPS/WSS E2E Suite (AC-01..AC-09 + Council B01..B11 + P0-1..P1-2)', () => {
  let tmpRoot
  let hostWorkspace
  let hostStateDir
  let guestStateDir
  let cleanups

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dshls-e2e-'))
    hostWorkspace = path.join(tmpRoot, 'host-workspace')
    hostStateDir = path.join(tmpRoot, 'host-state')
    guestStateDir = path.join(tmpRoot, 'guest-state')
    await fs.mkdir(hostWorkspace, { recursive: true })
    await fs.mkdir(hostStateDir, { recursive: true })
    await fs.mkdir(guestStateDir, { recursive: true })
    await fs.writeFile(path.join(hostWorkspace, 'src-untouched.txt'), 'ORIGINAL_HOST_SOURCE_V1', 'utf8')
    cleanups = []
  })

  afterEach(async () => {
    while (cleanups.length) {
      const fn = cleanups.pop()
      try { await fn() } catch {}
    }
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  async function startPair(opts = {}) {
    const runtime = opts.runtime || new InMemoryWorkspaceRuntime({
      workspaceId: 'ws-alpha',
      workspaceName: 'Alpha Project',
      workspaceDir: hostWorkspace,
      responseDelayMs: opts.responseDelayMs ?? 10,
      streamChunks: opts.streamChunks ?? true,
    })
    const host = new LiveShareHostService({
      host: '127.0.0.1',
      port: opts.port ?? 0,
      controlPort: opts.controlPort ?? 0,
      workspaceId: 'ws-alpha',
      workspaceName: 'Alpha Project',
      workspaceDir: hostWorkspace,
      stateDir: opts.stateDir ?? hostStateDir,
      runtime,
      maxFileBytes: opts.maxFileBytes ?? (20 * 1024 * 1024),
      softLimitBytes: opts.softLimitBytes ?? (256 * 1024),
      hardLimitBytes: opts.hardLimitBytes ?? (1024 * 1024),
      backpressureTimeoutMs: opts.backpressureTimeoutMs ?? 5000,
      onBeforePromptDispatch: opts.onBeforePromptDispatch || null,
    })
    await host.start()
    cleanups.push(() => host.stop())

    const guest = new LiveShareClientBridge({
      listenPort: 0,
      statePath: path.join(guestStateDir, 'guest-state.json'),
      autoReconnect: opts.autoReconnect !== false,
      reconnectBaseMs: 80,
      reconnectMaxMs: 300,
    })
    await guest.start({ autoConnect: false })
    cleanups.push(() => guest.stop())

    return { runtime, host, guest }
  }

  it('AC-02 + OPUS-06: rejects wildcard 0.0.0.0/:: bind, non-loopback controlHost, ?token=, and MITM cert before sending credentials', async () => {
    assert.throws(() => new LiveShareHostService({
      host: '0.0.0.0',
      workspaceDir: hostWorkspace,
      stateDir: hostStateDir,
    }), /0\.0\.0\.0|wildcard|concrete|bind/i)

    assert.throws(() => new LiveShareHostService({
      host: '::',
      workspaceDir: hostWorkspace,
      stateDir: hostStateDir,
    }), /::|wildcard|concrete|bind/i)

    // OPUS-06: non-loopback controlHost MUST be rejected!
    assert.throws(() => new LiveShareHostService({
      host: '127.0.0.1',
      controlHost: '192.168.1.50',
      workspaceDir: hostWorkspace,
      stateDir: hostStateDir,
    }), /loopback/i)

    const { host, guest } = await startPair()
    const pairing = host.createPairing()

    const queryLeakRes = await guest.upstreamRequest({
      host: host.host,
      port: host.port,
      fingerprintSha256: host.certPair.fingerprintSha256,
      method: 'GET',
      reqPath: '/api/sessions?token=should-never-pass',
      useAuth: false,
    })
    assert.equal(queryLeakRes.status, 400)
    assert.equal(queryLeakRes.json.error, 'TOKEN_IN_QUERY_FORBIDDEN')

    const mitmCert = generateSelfSignedCert({ hostIp: '127.0.0.1' })
    let mitmReceivedRequests = 0
    const mitmServer = https.createServer({ key: mitmCert.keyPem, cert: mitmCert.certPem }, (_req, res) => {
      mitmReceivedRequests++
      res.writeHead(200)
      res.end('mitm')
    })
    await new Promise((resolve) => mitmServer.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => new Promise((r) => mitmServer.close(() => r())))
    const mitmPort = mitmServer.address().port

    const mitmPairing = createPairingString({
      host: '127.0.0.1',
      port: mitmPort,
      fingerprintSha256: pairing.fingerprintSha256,
      ticket: pairing.ticket,
      protocolVersion: PROTOCOL_VERSION,
      workspaceName: 'Alpha Project',
    })

    await assert.rejects(
      () => guest.pair(mitmPairing, { deviceName: 'Guest-MITM-Check' }),
      (err) => err && err.code === 'TLS_FINGERPRINT_MISMATCH',
    )
    assert.equal(mitmReceivedRequests, 0, 'MITM server must receive ZERO HTTP requests / credentials')
  })

  it('AC-01 & AC-03 & P1-1: full workspace historical + new session auto-sync, metadata stripping, state dir outside workspace, and real Guest isolation', async () => {
    // P1-1: Verify default stateDir lives under $DSH_HOME/live-share/<wsId>, strictly OUTSIDE workspaceDir!
    const prevDshHome = process.env.DSH_HOME
    const fakeDshHome = path.join(tmpRoot, 'dsh-home')
    process.env.DSH_HOME = fakeDshHome
    try {
      const defHost = new LiveShareHostService({
        host: '127.0.0.1',
        port: 0,
        workspaceId: 'ws-state-check',
        workspaceDir: hostWorkspace,
      })
      assert.ok(defHost.stateDir.startsWith(path.resolve(fakeDshHome)), 'default stateDir is under DSH_HOME')
      assert.ok(!defHost.stateDir.startsWith(path.resolve(hostWorkspace)), 'stateDir MUST NOT live inside shared workspace')
    } finally {
      if (prevDshHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prevDshHome
    }

    const { runtime, host, guest } = await startPair()
    const hist1 = runtime.createSession({
      sessionId: 'sess-hist-1',
      title: 'Historical Session 1',
      initialEvents: [
        { role: 'user', kind: 'user_message', provenance: 'Host', text: 'History turn 1', host: { home: 'C:\\Users\\secret-host' }, parentSessionId: 'foreign-ws-parent-999' },
        { role: 'assistant', kind: 'assistant_message', provenance: 'Host', text: 'History reply 1' },
      ],
    })
    const hist2 = runtime.createSession({
      sessionId: 'sess-hist-2',
      title: 'Historical Session 2',
      initialEvents: [
        { role: 'user', kind: 'user_message', provenance: 'Host', text: 'History turn 2' },
      ],
    })

    await guest.pair(host.createPairing().pairingString, { deviceName: 'Guest-Laptop' })

    assert.ok(guest.lastReadyPayload, 'ready payload received')
    assert.equal(guest.lastReadyPayload.host?.home, undefined, 'host.home must be stripped from ready handshake')

    const syncedSessions = await guest.listSessions()
    assert.equal(syncedSessions.length, 2)
    assert.ok(syncedSessions.some((s) => s.sessionId === hist1.sessionId))
    assert.ok(syncedSessions.some((s) => s.sessionId === hist2.sessionId))

    const h1Events = guest.getSessionEvents(hist1.sessionId)
    assert.equal(h1Events.length, 2)
    assert.deepEqual(h1Events.map((e) => e.seq), [1, 2])
    assert.equal(h1Events[0].host?.home, undefined)
    assert.equal(h1Events[0].parentSessionId, undefined)

    // Verify Guest bridge source never imports DSH agent/session/host modules (structural INV-2 proof)
    const bridgeSrc = await fs.readFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/client-bridge.js'), 'utf8')
    assert.equal(/^\s*import\b[^\n]*(?:dsh-agent|dsh-session|host-service)/m.test(bridgeSrc), false)
    assert.equal(/\b(?:import|require)\s*\([^)]*(?:dsh-agent|dsh-session|host-service)/m.test(bridgeSrc), false)

    // Host creates a 3rd session -> Guest must auto-receive within <= 2 s!
    const t0 = Date.now()
    const createdOnHost = runtime.createSession({ sessionId: 'sess-live-3', title: 'Live Created Session' })
    await waitFor(() => guest.sessions.has(createdOnHost.sessionId), { timeoutMs: 2000, label: 'new session auto-sync' })
    assert.ok(Date.now() - t0 <= 2000)

    const guestUiRes = await httpLocalGet(guest.port, '/')
    assert.equal(guestUiRes.status, 200)
    assert.ok(!guestUiRes.text.includes('https://cdn.'))

    const hostUiRes = await httpLocalGet(host.controlPort, '/')
    assert.equal(hostUiRes.status, 200)
    assert.ok(hostUiRes.text.includes('同等权限'))
    assert.ok(hostUiRes.text.includes('一键急停'))
    assert.ok(hostUiRes.text.includes('overflow-wrap: anywhere'), 'UI-BUG-01 audit-row wrapping rule present')
    assert.ok(hostUiRes.text.includes('pairing-fingerprint-card'), 'B09 fingerprint verify card present (fake QR removed)')
    assert.ok(!hostUiRes.text.includes('pairing-qr-svg'), 'fake QR matrix must not exist anymore')
  })

  it('AC-04 + B04 + OPUS-03: equal-permission tool exec, >=20 turns, interrupt (TOOL_OUTCOME_UNKNOWN), scoped idempotency rollback + 409 in-progress + required clientMsgId', async () => {
    let failOnce = true
    let pausedOnce = false
    let releasePause = null
    const { runtime, host, guest } = await startPair({
      responseDelayMs: 5,
      onBeforePromptDispatch: async ({ clientMsgId }) => {
        if (clientMsgId === 'msg-rollback-test' && failOnce) {
          failOnce = false
          throw Object.assign(new Error('Simulated transient prep failure'), { status: 500, code: 'PREP_FAILED' })
        }
        if (clientMsgId === 'msg-inprogress-409' && !pausedOnce) {
          pausedOnce = true
          await new Promise((resolve) => { releasePause = resolve })
        }
      },
    })
    const sess = runtime.createSession({ sessionId: 'sess-collab', title: 'Equal-Perm Collab' })
    await guest.pair(host.createPairing().pairingString, { deviceName: 'Guest-CoPilot' })

    // B04 / HYDROGEN-06: missing or short clientMsgId MUST return 400 INVALID_CLIENT_MSG_ID!
    const shortIdRes = await guest.upstreamRequest({
      method: 'POST',
      reqPath: `/api/sessions/${sess.sessionId}/prompt`,
      body: { text: 'short id', clientMsgId: 'abc' },
    })
    assert.equal(shortIdRes.status, 400)
    assert.equal(shortIdRes.json.error, 'INVALID_CLIENT_MSG_ID')

    // B04 / SONNET-02: failed prep rolls back idempotency so retry with SAME clientMsgId SUCCEEDS!
    await assert.rejects(
      () => guest.sendPrompt(sess.sessionId, { text: 'Retry after fail', clientMsgId: 'msg-rollback-test' }),
      (err) => err && err.status === 500,
    )
    const retryAfterRollback = await guest.sendPrompt(sess.sessionId, { text: 'Retry after fail', clientMsgId: 'msg-rollback-test' })
    assert.equal(retryAfterRollback.duplicate, false, 'retry after failed prep MUST execute (not silently dropped!)')

    // B04 / SONNET-02: concurrent duplicate while first is still preparing returns 409 PROMPT_IN_PROGRESS!
    const pFirst = guest.sendPrompt(sess.sessionId, { text: 'In flight', clientMsgId: 'msg-inprogress-409' })
    await waitFor(() => typeof releasePause === 'function', { label: 'first prompt paused in prep' })
    await assert.rejects(
      () => guest.sendPrompt(sess.sessionId, { text: 'In flight', clientMsgId: 'msg-inprogress-409' }),
      (err) => err && err.status === 409 && err.code === 'PROMPT_IN_PROGRESS',
    )
    releasePause()
    const pFirstRes = await pFirst
    assert.equal(pFirstRes.duplicate, false)

    // B04: Cross-device idempotency isolation — Guest B can use same clientMsgId without reading Guest A's result!
    const guestB = new LiveShareClientBridge({ listenPort: 0, autoReconnect: false })
    await guestB.start({ autoConnect: false })
    cleanups.push(() => guestB.stop())
    await guestB.pair(host.createPairing().pairingString, { deviceName: 'Guest-B' })
    const crossDevice = await guestB.sendPrompt(sess.sessionId, { text: 'Guest B same id', clientMsgId: 'msg-inprogress-409' })
    assert.equal(crossDevice.duplicate, false, 'clientMsgId MUST be scoped per deviceId+sessionId')

    // OPUS-03: InMemory write_file rejects sibling-prefix traversal & absolute path!
    await guest.sendPrompt(sess.sessionId, {
      text: 'Try sibling escape',
      clientMsgId: 'msg-opus03-escape',
      toolCall: { name: 'write_file', relativePath: '../host-workspace-evil/pwn.txt', content: 'NO', delayMs: 2 },
    })
    await waitFor(() => runtime.getEventsAfter(sess.sessionId, 0, 200).events.some((e) => e.kind === 'assistant_error'), { label: 'escape blocked' })

    // 1. Equal-permission valid write_file inside Host workspace
    await guest.sendPrompt(sess.sessionId, {
      text: 'Write proof file on Host',
      clientMsgId: 'msg-tool-write-1',
      toolCall: { name: 'write_file', relativePath: 'guest-equal-perm-proof.txt', content: 'EQUAL_PERMISSION_PROVEN', delayMs: 5 },
    })
    await waitFor(async () => {
      try {
        return (await fs.readFile(path.join(hostWorkspace, 'guest-equal-perm-proof.txt'), 'utf8')) === 'EQUAL_PERMISSION_PROVEN'
      } catch { return false }
    }, { label: 'host file written by guest tool call' })

    // 2. Mid-tool interrupt -> TOOL_OUTCOME_UNKNOWN
    await guest.sendPrompt(sess.sessionId, {
      text: 'Run slow tool then interrupt',
      clientMsgId: 'msg-slow-interrupt',
      toolCall: { name: 'write_file', relativePath: 'should-not-finish.txt', content: 'SHOULD_ABORT', delayMs: 400 },
    })
    const cancelRes = await guest.cancelSession(sess.sessionId)
    assert.equal(cancelRes.interrupted, true)
    assert.equal(cancelRes.outcome, 'TOOL_OUTCOME_UNKNOWN')
    await waitFor(() => guest.getSessionEvents(sess.sessionId).some((e) => e.outcome === 'TOOL_OUTCOME_UNKNOWN'), { label: 'TOOL_OUTCOME_UNKNOWN synced' })

    // 3. Completed duplicate retries -> 200 duplicate:true with 0 duplicate executions
    const first = await guest.sendPrompt(sess.sessionId, { text: 'Idempotent command', clientMsgId: 'msg-dedup-001' })
    const dup1 = await guest.sendPrompt(sess.sessionId, { text: 'Idempotent command', clientMsgId: 'msg-dedup-001' })
    const dup2 = await guest.sendPrompt(sess.sessionId, { text: 'Idempotent command', clientMsgId: 'msg-dedup-001' })
    assert.equal(first.duplicate, false)
    assert.equal(dup1.duplicate, true)
    assert.equal(dup2.duplicate, true)

    // 4. >= 20 interleaved turns
    const sentClientIds = []
    for (let i = 0; i < 10; i++) {
      await runtime.submitPrompt(sess.sessionId, { text: `Host turn ${i}`, provenance: 'Host' })
      const cid = `guest-turn-000${i}`
      sentClientIds.push(cid)
      await guest.sendPrompt(sess.sessionId, { text: `Guest turn ${i}`, clientMsgId: cid })
    }

    await waitFor(() => {
      const s = runtime.getSession(sess.sessionId)
      const hostLast = runtime.getEventsAfter(sess.sessionId, 0, 1000).lastSeq
      return s.status === 'idle' && hostLast >= 25 && guest.getLastDurableSeq(sess.sessionId) === hostLast
    }, { timeoutMs: 4000, label: 'all >=20 interleaved turns synced' })

    const hostEventCount = runtime.getEventsAfter(sess.sessionId, 0, 1000).lastSeq
    const guestEvents = guest.getSessionEvents(sess.sessionId)
    assert.equal(guestEvents.length, hostEventCount)
    assert.equal(runtime.executedPrompts.filter((p) => p.clientMsgId === 'msg-dedup-001').length, 1)
    for (const cid of sentClientIds) {
      const ev = guestEvents.find((e) => e.clientMsgId === cid)
      assert.ok(ev && ev.provenance === 'Guest' && ev.deviceName === 'Guest-CoPilot')
    }
  })

  it('AC-05, AC-07, AC-08 + B02 + P1-2 + OPUS-07: multimodal uploads, server-side attachment ID resolution, HEAD /api/attachments, CSP on /local/attachments, and 8 malicious uploads blocked', async () => {
    const { runtime, host, guest } = await startPair({ maxFileBytes: 128 * 1024 })
    const sess = runtime.createSession({ sessionId: 'sess-files', title: 'Multimodal Session' })

    const foreignPath = path.join(tmpRoot, 'foreign-secret.txt')
    await fs.writeFile(foreignPath, 'TOP_SECRET_OTHER_WORKSPACE', 'utf8')
    runtime.registerForeignAttachment('ws-other-private', 'sess-other-1', {
      id: 'att-foreign-secret',
      filePath: foreignPath,
      mime: 'text/plain',
      filename: 'foreign-secret.txt',
    })

    const pairing = host.createPairing()
    await guest.pair(pairing.pairingString, { deviceName: 'Guest-Files' })

    // Reused ticket -> 401; expired ticket -> 401; tampered token -> 401; bad protocolVersion -> 426
    const guest2 = new LiveShareClientBridge({ listenPort: 0, autoReconnect: false })
    await assert.rejects(() => guest2.pair(pairing.pairingString, { deviceName: 'Replay' }), (e) => e.status === 401)

    const expPairing = host.createPairing({ ttlMs: 1 })
    await new Promise((r) => setTimeout(r, 25))
    await assert.rejects(() => guest2.pair(expPairing.pairingString, { deviceName: 'Expired' }), (e) => e.status === 401)

    const unauthRes = await guest.upstreamRequest({
      method: 'GET',
      reqPath: '/api/sessions',
      useAuth: false,
      headers: { Authorization: 'Bearer tampered-invalid-token-0000' },
    })
    assert.equal(unauthRes.status, 401)

    const badVerGuest = new LiveShareClientBridge({ listenPort: 0, protocolVersion: 99, autoReconnect: false })
    await assert.rejects(
      () => badVerGuest.pair(host.createPairing().pairingString, { deviceName: 'Old' }),
      (e) => e.status === 426 && e.code === 'PROTOCOL_VERSION_MISMATCH',
    )

    // Upload valid PNG, PDF, JS
    const pngBuf = buildMinimalPng(64, 64)
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8')
    const txtBuf = Buffer.from('export const hello = "world";\n', 'utf8')

    const pngUp = await guest.uploadFile(sess.sessionId, { filename: 'screenshot.png', mime: 'image/png', buffer: pngBuf })
    const pdfUp = await guest.uploadFile(sess.sessionId, { filename: 'spec.pdf', mime: 'application/pdf', buffer: pdfBuf })
    const txtUp = await guest.uploadFile(sess.sessionId, { filename: 'snippet.js', mime: 'text/plain', buffer: txtBuf })
    assert.equal(pngUp.status, 201)
    assert.equal(pdfUp.status, 201)
    assert.equal(txtUp.status, 201)

    // B02 / OPUS-02: Guest-forged foreign attachment ID / Host absolutePath on /prompt MUST be rejected with 403!
    const forgedRes = await guest.upstreamRequest({
      method: 'POST',
      reqPath: `/api/sessions/${sess.sessionId}/prompt`,
      body: {
        text: 'Read foreign secret',
        clientMsgId: 'msg-forged-att-01',
        attachments: [{ id: 'att-foreign-secret', absolutePath: 'C:\\Users\\victim\\.ssh\\id_rsa' }],
      },
    })
    assert.equal(forgedRes.status, 403)
    assert.equal(forgedRes.json.error, 'CROSS_WORKSPACE_FORBIDDEN')

    // B02: Even if Guest sends extra absolutePath alongside a VALID id, Host strips it and uses Host-constructed descriptor!
    const validPromptRes = await guest.upstreamRequest({
      method: 'POST',
      reqPath: `/api/sessions/${sess.sessionId}/prompt`,
      body: {
        text: 'Analyze uploaded snippet.js',
        clientMsgId: 'msg-valid-att-001',
        attachments: [{ id: txtUp.json.id, absolutePath: 'C:\\forged\\path', filePath: 'C:\\forged\\path' }],
        toolCall: { name: 'read_attachment', attachmentId: txtUp.json.id, delayMs: 5 },
      },
    })
    assert.equal(validPromptRes.status, 200)
    assert.equal(validPromptRes.json.event.attachments[0].absolutePath, undefined)
    assert.equal(validPromptRes.json.event.attachments[0].filePath, undefined)

    await waitFor(
      () => guest.getSessionEvents(sess.sessionId).some((e) => e.toolResult && e.toolResult.preview?.includes('hello')),
      { label: 'Host Agent read uploaded attachment' },
    )

    // P1-2: GET and HEAD /api/attachments/:aid both succeed with no-store & nosniff
    const validAtt = await guest.fetchAttachment(pngUp.json.id)
    assert.equal(validAtt.status, 200)
    assert.deepEqual(validAtt.body, pngBuf)
    assert.ok(String(validAtt.headers['cache-control'] || '').includes('no-store'))
    assert.equal(validAtt.headers['x-content-type-options'], 'nosniff')

    const headAtt = await guest.fetchAttachment(pngUp.json.id, { method: 'HEAD' })
    assert.equal(headAtt.status, 200)
    assert.equal(headAtt.body.length, 0)

    // OPUS-07: Local loopback /local/attachments/:aid enforces sandbox CSP + attachment disposition!
    const localAtt = await httpLocalGet(guest.port, `/local/attachments/${encodeURIComponent(pngUp.json.id)}`)
    assert.equal(localAtt.status, 200)
    assert.equal(localAtt.headers['content-security-policy'], "default-src 'none'; sandbox")
    assert.ok(String(localAtt.headers['content-disposition'] || '').toLowerCase().startsWith('attachment'))

    // Foreign-workspace attachment -> 403
    const foreignAtt = await guest.fetchAttachment('att-foreign-secret')
    assert.equal(foreignAtt.status, 403)
    assert.ok(!foreignAtt.body.toString('utf8').includes('TOP_SECRET_OTHER_WORKSPACE'))

    // AC-08: 8 malicious uploads 100% rejected!
    const maliciousSamples = [
      { label: '1.path-traversal', filename: '../../../escape.txt', mime: 'text/plain', buffer: Buffer.from('evil') },
      { label: '2.absolute-path', filename: '/etc/passwd', mime: 'text/plain', buffer: Buffer.from('root:x:0:0') },
      { label: '3.windows-reserved-CON', filename: 'CON.txt', mime: 'text/plain', buffer: Buffer.from('win') },
      { label: '4.oversized-file', filename: 'huge.txt', mime: 'text/plain', buffer: Buffer.alloc(140 * 1024, 0x61) },
      { label: '5.50kb-png-pixel-bomb', filename: 'bomb.png', mime: 'image/png', buffer: buildMinimalPng(20000, 20000, 48 * 1024) },
      { label: '6.executable-svg', filename: 'xss.svg', mime: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>') },
      { label: '7.executable-html', filename: 'phish.html', mime: 'text/html', buffer: Buffer.from('<!doctype html><script>alert(1)</script>') },
      { label: '8.spoofed-png-script', filename: 'fake.png', mime: 'image/png', buffer: Buffer.from('#!/bin/sh\necho pwned\n') },
    ]
    for (const sample of maliciousSamples) {
      const res = await guest.uploadFile(sess.sessionId, sample)
      assert.ok(res.status >= 400, `Malicious sample ${sample.label} MUST be rejected, got HTTP ${res.status}`)
    }

    assert.equal(await fs.readFile(path.join(hostWorkspace, 'src-untouched.txt'), 'utf8'), 'ORIGINAL_HOST_SOURCE_V1')
    const inboxDir = path.join(hostWorkspace, '.dsh-live-inbox', sess.sessionId)
    assert.equal((await fs.readdir(inboxDir)).length, 3)
  })

  it('AC-06 + B03 + B05 + P0-3 + P0-4 + B06: gap replay, Host restart auto-reconnect, event-ref >hardLimit, backfill error safety, sticky disconnect, requireMasked', async () => {
    const { runtime, host, guest } = await startPair({
      softLimitBytes: 16 * 1024,
      hardLimitBytes: 64 * 1024,
      backpressureTimeoutMs: 1200,
    })
    const sess = runtime.createSession({ sessionId: 'sess-gap', title: 'Gap Replay Session' })
    const statePath = path.join(guestStateDir, 'guest-state.json')
    const savedPort = host.port
    const savedFp = host.certPair.fingerprintSha256

    await guest.pair(host.createPairing().pairingString, { deviceName: 'Guest-Gap' })
    runtime.appendDurableEvent(sess.sessionId, { role: 'user', kind: 'user_message', provenance: 'Host', text: 'Before drop 1' })
    runtime.appendDurableEvent(sess.sessionId, { role: 'assistant', kind: 'assistant_message', provenance: 'Host', text: 'Before drop 2' })
    await waitFor(() => guest.getLastDurableSeq(sess.sessionId) === 2, { label: 'initial seq 2 synced' })

    // B05 / SONNET-03: Oversize durable event (> hardLimitBytes 64 KiB) uses event-ref fallback -> healthy Guest NOT evicted!
    const oversizePayload = 'BIG_OUTPUT_' + 'Z'.repeat(80 * 1024)
    runtime.appendDurableEvent(sess.sessionId, { role: 'assistant', kind: 'assistant_message', provenance: 'Host', text: oversizePayload })
    await waitFor(() => guest.getLastDurableSeq(sess.sessionId) === 3, { timeoutMs: 3000, label: 'oversize event synced via event-ref' })
    assert.equal(guest.connected, true, 'healthy Guest MUST NOT be evicted on oversize durable event')
    assert.equal(guest.getSessionEvents(sess.sessionId)[2].text, oversizePayload)

    // P0-4 / SONNET-08: POST /local/disconnect stays disconnected after 500ms; POST /local/reconnect reconnects!
    const discRes = await httpLocalReq(guest.port, 'POST', '/local/disconnect', { body: {} })
    assert.equal(discRes.status, 200)
    await new Promise((r) => setTimeout(r, 500))
    assert.equal(guest.connected, false, 'user disconnect MUST stay disconnected after 500ms')

    // Emit missed events while Guest is disconnected -> reconnect replays gap with 0 loss / 0 dup
    for (let i = 4; i <= 12; i++) {
      runtime.emitLiveChunk(sess.sessionId, `chunk-${i}`)
      runtime.appendDurableEvent(sess.sessionId, { role: 'assistant', kind: 'assistant_message', provenance: 'Host', text: `Missed event ${i}` })
    }
    const reconnRes = await httpLocalReq(guest.port, 'POST', '/local/reconnect', { body: {} })
    assert.equal(reconnRes.status, 200)
    await waitFor(() => guest.getLastDurableSeq(sess.sessionId) === 12, { label: 'gap replayed to seq 12' })
    assert.equal(guest.getSessionEvents(sess.sessionId).length, 12)

    // B03 / SONNET-01 / HYDROGEN-04: Backfill error during connect rejects cleanly without crashing process & resets backfilling=false!
    const badGuest = new LiveShareClientBridge({ listenPort: 0, autoReconnect: false })
    badGuest.credentials = { ...guest.credentials }
    const origUpstream = badGuest.upstreamRequest.bind(badGuest)
    badGuest.upstreamRequest = async (opts) => {
      if (String(opts.reqPath).includes('/events')) {
        return { status: 500, headers: {}, body: Buffer.from('{}'), json: { error: 'INJECTED_500' } }
      }
      return origUpstream(opts)
    }
    await assert.rejects(() => badGuest.connectWebSocket(), (err) => err && err.status === 500)
    for (const st of badGuest.sessionCursors.values()) {
      assert.equal(st.backfilling, false, 'backfilling MUST reset to false on error')
    }
    await badGuest.stop()

    // B05 / SONNET-06: Unmasked client WS frame rejected by Host (requireMasked: true)!
    const unmaskedSock = await connectPinnedTls({ host: host.host, port: host.port, fingerprintSha256: savedFp })
    cleanups.push(() => { try { unmaskedSock.destroy() } catch {} })
    const unmaskedKey = crypto.randomBytes(16).toString('base64')
    unmaskedSock.write(
      'GET /ws HTTP/1.1\r\n' +
      `Host: ${host.host}:${host.port}\r\n` +
      'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Key: ${unmaskedKey}\r\nSec-WebSocket-Version: 13\r\n` +
      `Authorization: Bearer ${guest.credentials.deviceToken}\r\n` +
      `x-dshls-protocol-version: ${PROTOCOL_VERSION}\r\n\r\n`,
    )
    await new Promise((r) => unmaskedSock.once('data', r))
    const unmaskedClosed = new Promise((r) => unmaskedSock.once('close', () => r(true)))
    unmaskedSock.write(encodeWsFrame(WS_OPCODE.TEXT, Buffer.from('{"type":"ack","ackSeq":1}'), { mask: false }))
    assert.equal(await Promise.race([unmaskedClosed, new Promise((r) => setTimeout(() => r(false), 1500))]), true, 'Host MUST close unmasked client WS frame')

    // P0-3: Host STOP + RESTART on same port & stateDir -> persisted TLS cert reused & Guest auto-reconnects WITHOUT re-pairing!
    await guest.stop()
    await host.stop()
    const restartedRuntime = new InMemoryWorkspaceRuntime({ workspaceId: 'ws-alpha', workspaceName: 'Alpha Project', workspaceDir: hostWorkspace })
    restartedRuntime.createSession({ sessionId: 'sess-after-restart', title: 'Post Restart Session' })
    const restartedHost = new LiveShareHostService({
      host: '127.0.0.1',
      port: savedPort,
      controlPort: 0,
      workspaceId: 'ws-alpha',
      workspaceName: 'Alpha Project',
      workspaceDir: hostWorkspace,
      stateDir: hostStateDir,
      runtime: restartedRuntime,
    })
    await restartedHost.start()
    cleanups.push(() => restartedHost.stop())
    assert.equal(restartedHost.certPair.fingerprintSha256, savedFp, 'Host restart MUST reuse persisted TLS fingerprint (P0-3)')

    const restartedGuest = new LiveShareClientBridge({ listenPort: 0, statePath, autoReconnect: true })
    await restartedGuest.start({ autoConnect: true })
    cleanups.push(() => restartedGuest.stop())
    assert.equal(restartedGuest.connected, true, 'Previously paired Guest MUST auto-reconnect after Host restart without re-pairing!')
    assert.ok(restartedGuest.sessions.has('sess-after-restart'))
  })

  it('P1-fix: Guest drops stale cached sessions absent from ready.sessions instead of failing backfill with SESSION_NOT_FOUND', async () => {
    const { runtime, host, guest } = await startPair()
    const stale = runtime.createSession({ sessionId: 'sess-will-vanish', title: 'Stale Session' })
    await guest.pair(host.createPairing().pairingString, { deviceName: 'Guest-Stale' })
    assert.ok(guest.sessions.has('sess-will-vanish'), 'guest cached the session after pairing')

    // Simulate a Host restart that no longer has that session: guest keeps its old cache.
    await guest.stop()
    await host.stop()
    const newRuntime = new InMemoryWorkspaceRuntime({ workspaceId: 'ws-alpha', workspaceName: 'Alpha Project', workspaceDir: hostWorkspace })
    const newHost = new LiveShareHostService({
      host: '127.0.0.1',
      port: 0,
      controlPort: 0,
      workspaceId: 'ws-alpha',
      workspaceName: 'Alpha Project',
      workspaceDir: hostWorkspace,
      stateDir: hostStateDir,
      runtime: newRuntime,
    })
    await newHost.start()
    cleanups.push(() => newHost.stop())

    const again = new LiveShareClientBridge({ listenPort: 0, statePath: path.join(guestStateDir, 'guest-state.json'), autoReconnect: false })
    await again.start({ autoConnect: false })
    cleanups.push(() => again.stop())
    // reconnect to the same port: patch the saved host/port to the newHost's endpoint
    again.credentials.host = '127.0.0.1'
    again.credentials.port = newHost.port
    again.credentials.fingerprintSha256 = newHost.certPair.fingerprintSha256
    await again.connectWebSocket()
    assert.equal(again.connected, true, 'guest must reconnect despite a vanished cached session')
    assert.equal(again.sessions.has('sess-will-vanish'), false, 'stale session cache entry must be dropped')
  })

  it('AC-09 + B01 (OPUS-01 held-body kill-race PoC) + B06 (stop during connect + terminal kick) + B09 (rebind & restart)', async () => {
    const { runtime, host, guest: guestA } = await startPair({ responseDelayMs: 5 })
    const sess = runtime.createSession({ sessionId: 'sess-kill', title: 'Kill Switch Session' })

    // B01 / OPUS-01 REGRESSION: Held-body REST prompt in flight when Host kicks device -> ZERO execution!
    const guestRace = new LiveShareClientBridge({ listenPort: 0, autoReconnect: false })
    await guestRace.start({ autoConnect: false })
    cleanups.push(() => guestRace.stop())
    await guestRace.pair(host.createPairing().pairingString, { deviceName: 'Race-Attacker', connectWs: false })

    const bodyJson = JSON.stringify({ text: 'POST_KICK_RACE_PAYLOAD', clientMsgId: 'msg-kill-race-01' })
    const rawTls = await connectPinnedTls({
      host: host.host,
      port: host.port,
      fingerprintSha256: host.certPair.fingerprintSha256,
    })
    cleanups.push(() => { try { rawTls.destroy() } catch {} })
    // Send ONLY HTTP headers + first 5 bytes of body, holding the rest!
    rawTls.write(
      `POST /api/sessions/${sess.sessionId}/prompt HTTP/1.1\r\n` +
      `Host: ${host.host}:${host.port}\r\n` +
      'Content-Type: application/json\r\n' +
      `Content-Length: ${Buffer.byteLength(bodyJson)}\r\n` +
      `Authorization: Bearer ${guestRace.credentials.deviceToken}\r\n` +
      `x-dshls-protocol-version: ${PROTOCOL_VERSION}\r\n\r\n` +
      bodyJson.slice(0, 5),
    )
    await new Promise((r) => setTimeout(r, 40))

    // Host kicks device while REST request body is still held!
    const raceKick = host.kickDevice(guestRace.credentials.deviceId, 'opus01_race_kick')
    assert.ok(raceKick.destroyedRequests >= 1, 'AtomicKillSwitch MUST track and destroy in-flight REST request')
    try { rawTls.write(bodyJson.slice(5)) } catch {}
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(runtime.executedPrompts.filter((p) => p.clientMsgId === 'msg-kill-race-01').length, 0, 'OPUS-01: held-body prompt MUST NOT execute after kick!')

    // Pair Guest-A (autoReconnect: true!) and Guest-B
    await guestA.pair(host.createPairing().pairingString, { deviceName: 'Guest-A' })
    const guestB = new LiveShareClientBridge({ listenPort: 0, autoReconnect: false })
    await guestB.start({ autoConnect: false })
    cleanups.push(() => guestB.stop())
    await guestB.pair(host.createPairing().pairingString, { deviceName: 'Guest-B' })

    // Start a slow tool run by Guest-A -> kicking Guest-A MUST abort Guest-A's active run!
    await guestA.sendPrompt(sess.sessionId, {
      text: 'Long running tool by Guest-A',
      clientMsgId: 'msg-abort-on-kick',
      toolCall: { name: 'write_file', relativePath: 'must-not-write.txt', content: 'NO', delayMs: 600 },
    })
    const kickRes = host.kickDevice(guestA.credentials.deviceId, 'test_kick')
    assert.ok(kickRes.elapsedMs <= 1000)
    await waitFor(() => !guestA.connected && guestA.revoked && !guestA.reconnecting, {
      timeoutMs: 1500,
      label: 'Guest-A with autoReconnect=true transitions to revoked=true and stops spinning',
    })
    assert.equal(runtime.getSession(sess.sessionId).status, 'idle', 'active run started by kicked device aborted immediately')

    // Guest-B stays connected -> Emergency Stop All kills Guest-B <= 1s
    assert.equal(guestB.connected, true)
    const stopRes = host.emergencyStop('test_emergency_stop')
    assert.ok(stopRes.elapsedMs <= 1000)
    await waitFor(() => !guestB.connected, { timeoutMs: 1000, label: 'Guest-B killed <= 1s' })

    // B09: /control/restart re-arms Host while keeping revoked tokens permanently invalid, and /control/rebind rebinds!
    const restartRes = await httpLocalReq(host.controlPort, 'POST', '/control/restart', { body: {} })
    assert.equal(restartRes.status, 200)
    assert.equal(restartRes.json.killed, false)
    assert.equal((await guestB.upstreamRequest({ method: 'GET', reqPath: '/api/sessions' })).status, 401, 'old revoked token stays permanently rejected after restart')

    const rebindRes = await httpLocalReq(host.controlPort, 'POST', '/control/rebind', { body: { host: '127.0.0.1', port: 0 } })
    assert.equal(rebindRes.status, 200)
    assert.equal(rebindRes.json.listening, true)

    // B06 / SONNET-05: stop() while connectWebSocket() is in flight leaks ZERO sockets!
    const freshGuest = new LiveShareClientBridge({ listenPort: 0, autoReconnect: false })
    await freshGuest.start({ autoConnect: false })
    await freshGuest.pair(host.createPairing().pairingString, { deviceName: 'Stop-Race', connectWs: false })
    const connectAttempt = freshGuest.connectWebSocket().catch(() => {})
    await freshGuest.stop()
    await connectAttempt
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(host.getStatus().activeSocketCount, 0, 'stop() during connect must leave 0 leaked sockets on Host')
  })

  it('Loopback UI/SSE flows, DNS-rebinding Host header rejection, missing/mismatched WS version (P1-2), and real dual-process CLI smoke test', async () => {
    const { runtime, host, guest } = await startPair()
    runtime.createSession({ sessionId: 'sess-ui', title: 'UI Loopback Session' })

    assert.equal((await httpLocalReq(host.controlPort, 'GET', '/control/status', { headers: { Host: 'evil.attacker.com:8931' } })).status, 403)
    assert.equal((await httpLocalReq(guest.port, 'GET', '/local/status', { headers: { Host: 'evil.attacker.com:8932' } })).status, 403)

    const pairApiRes = await httpLocalReq(host.controlPort, 'POST', '/control/pairing', { body: {} })
    assert.equal(pairApiRes.status, 200)
    const localPairRes = await httpLocalReq(guest.port, 'POST', '/local/pair', {
      body: { pairingString: pairApiRes.json.pairingString, deviceName: 'UI-Guest' },
    })
    assert.equal(localPairRes.status, 200)

    // P1-2: Missing x-dshls-protocol-version on /ws upgrade MUST return 426!
    const missingVerSock = await connectPinnedTls({ host: host.host, port: host.port, fingerprintSha256: host.certPair.fingerprintSha256 })
    cleanups.push(() => { try { missingVerSock.destroy() } catch {} })
    missingVerSock.write(
      'GET /ws HTTP/1.1\r\n' +
      `Host: ${host.host}:${host.port}\r\n` +
      'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\n` +
      'Sec-WebSocket-Version: 13\r\n' +
      `Authorization: Bearer ${guest.credentials.deviceToken}\r\n\r\n`,
    )
    const respHead = await new Promise((r) => missingVerSock.once('data', (d) => r(d.toString('utf8'))))
    assert.ok(respHead.startsWith('HTTP/1.1 426'), `Expected 426 when x-dshls-protocol-version omitted, got: ${respHead.slice(0, 60)}`)

    // SSE /local/stream receives live event pushed from Host
    const sseChunks = []
    const sseDone = new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port: guest.port, path: '/local/stream' }, (res) => {
        res.on('data', (c) => {
          sseChunks.push(c.toString('utf8'))
          if (sseChunks.join('').includes('HELLO_VIA_SSE')) {
            req.destroy()
            resolve()
          }
        })
      })
      req.on('error', () => resolve())
      cleanups.push(() => req.destroy())
    })
    const promptRes = await httpLocalReq(guest.port, 'POST', '/local/sessions/sess-ui/prompt', {
      body: { text: 'HELLO_VIA_SSE', clientMsgId: 'ui-sse-0001' },
    })
    assert.equal(promptRes.status, 200)
    await Promise.race([sseDone, new Promise((_, rej) => setTimeout(() => rej(new Error('SSE timeout')), 3000))])
    assert.ok(sseChunks.join('').includes('HELLO_VIA_SSE'))

    // Real dual-process CLI smoke test
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
    const badHostExit = await new Promise((resolve) => {
      const p = spawn(process.execPath, [path.join(repoRoot, 'scripts', 'start-host.mjs'), '--host', '0.0.0.0', '--workspace', hostWorkspace], {
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      p.on('exit', (code) => resolve(code))
    })
    assert.notEqual(badHostExit, 0)

    const hostProc = spawn(process.execPath, [
      path.join(repoRoot, 'scripts', 'start-host.mjs'),
      '--host', '127.0.0.1',
      '--port', '0',
      '--control-port', '0',
      '--workspace', hostWorkspace,
      '--seed-demo',
    ], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DSH_HOME: path.join(tmpRoot, 'cli-dsh-home') } })
    cleanups.push(() => { try { hostProc.kill('SIGTERM') } catch {} })

    let hostStdout = ''
    hostProc.stdout.on('data', (d) => { hostStdout += d.toString('utf8') })
    await waitFor(() => /dshls:\/\/v1\/[A-Za-z0-9_-]+/.test(hostStdout), { timeoutMs: 4000, label: 'host CLI pairing output' })
    const pairingStr = /dshls:\/\/v1\/[A-Za-z0-9_-]+/.exec(hostStdout)[0]

    const guestProc = spawn(process.execPath, [
      path.join(repoRoot, 'scripts', 'start-guest.mjs'),
      '--pair', pairingStr,
      '--port', '0',
      '--device-name', 'CLI-Guest-PC',
      '--state', path.join(guestStateDir, 'cli-guest.json'),
    ], { stdio: ['ignore', 'pipe', 'pipe'] })
    cleanups.push(() => { try { guestProc.kill('SIGTERM') } catch {} })

    let guestStdout = ''
    guestProc.stdout.on('data', (d) => { guestStdout += d.toString('utf8') })
    await waitFor(() => guestStdout.includes('Connected       : true') && guestStdout.includes('1 sessions synced'), {
      timeoutMs: 4000,
      label: 'guest CLI paired & synced with host CLI',
    })
  })
})
