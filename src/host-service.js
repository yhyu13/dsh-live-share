import https from 'node:https'
import http from 'node:http'
import os from 'node:os'
import { EventEmitter } from 'node:events'
import crypto from 'node:crypto'
import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

import {
  PROTOCOL_VERSION,
  computeAcceptKey,
  LiveWebSocketConnection,
  IdempotencyLedger,
} from './protocol.js'
import {
  validateBindHost,
  listCandidateInterfaces,
  generateSelfSignedCert,
  computeCertFingerprintSha256,
  PairingAndRevocationStore,
  createPairingString,
  AtomicKillSwitch,
} from './security.js'
import { UploadQuarantine } from './upload-quarantine.js'
import { WorkspaceAttachmentProxy } from './attachment-proxy.js'
import { renderHostControlHtml } from './guest-dialog-html.js'

const MAX_JSON_BODY_BYTES = 1024 * 1024
const MIN_CLIENT_MSG_ID_LEN = 8

function sanitizeDirSegment(value) {
  const clean = String(value || 'default').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64)
  return clean || 'default'
}

function normalizePathForCompare(p) {
  const resolved = path.resolve(String(p || ''))
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isWithinDir(baseDir, candidatePath) {
  const baseNorm = normalizePathForCompare(baseDir)
  const candNorm = normalizePathForCompare(candidatePath)
  const rel = path.relative(baseNorm, candNorm)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function assertLoopbackControlHost(host) {
  const validated = validateBindHost(host)
  if (validated !== '127.0.0.1' && validated !== '::1') {
    const err = new Error(`Control server MUST bind to loopback (127.0.0.1 or ::1), got "${validated}"`)
    err.code = 'CONTROL_HOST_MUST_BE_LOOPBACK'
    throw err
  }
  return validated
}

function remoteAddressIsLoopback(req) {
  const addr = String(req?.socket?.remoteAddress || '').trim().toLowerCase()
  if (!addr) return false
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  })
  res.end(body)
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(html),
  })
  res.end(html)
}

function hostIsLoopback(req) {
  const host = String(req.headers.host || '').trim().toLowerCase()
  if (!host) return false
  const hostname = host.startsWith('[')
    ? host.slice(1, host.indexOf(']'))
    : host.split(':')[0]
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1'
}

function originAllowedForLoopback(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    const parsed = new URL(origin)
    const reqHost = String(req.headers.host || '').trim().toLowerCase()
    const okHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]'
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      okHost &&
      parsed.host.toLowerCase() === reqHost
  } catch {
    return false
  }
}

function readJsonBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let done = false
    const fail = (err) => {
      if (done) return
      done = true
      chunks.length = 0
      reject(err)
    }
    req.on('data', (chunk) => {
      if (done) return
      total += chunk.length
      if (total > maxBytes) {
        req.pause()
        fail(Object.assign(new Error('JSON request body too large'), {
          status: 413,
          code: 'BODY_TOO_LARGE',
          closeConnection: true,
        }))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (done) return
      done = true
      if (!chunks.length) return resolve({})
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(Object.assign(new Error('JSON body must be an object'), { status: 400, code: 'INVALID_JSON' }))
        }
        resolve(parsed)
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload'), { status: 400, code: 'INVALID_JSON' }))
      }
    })
    req.on('aborted', () => {
      fail(Object.assign(new Error('Request aborted'), { status: 499, code: 'REQUEST_ABORTED' }))
    })
    req.on('error', fail)
  })
}

function readRawBodyWithCap(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const declaredLen = Number(req.headers['content-length'])
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      return reject(Object.assign(new Error(`Upload exceeds maximum allowed size (${maxBytes} bytes)`), {
        status: 413,
        code: 'FILE_TOO_LARGE',
        closeConnection: true,
      }))
    }
    const chunks = []
    let total = 0
    let done = false
    const fail = (err) => {
      if (done) return
      done = true
      chunks.length = 0
      reject(err)
    }
    req.on('data', (chunk) => {
      if (done) return
      total += chunk.length
      if (total > maxBytes) {
        req.pause()
        const err = Object.assign(new Error(`Upload exceeds maximum allowed size (${maxBytes} bytes)`), {
          status: 413,
          code: 'FILE_TOO_LARGE',
          closeConnection: true,
        })
        fail(err)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (done) return
      done = true
      resolve(Buffer.concat(chunks))
    })
    req.on('aborted', () => {
      fail(Object.assign(new Error('Upload stream aborted'), { status: 499, code: 'UPLOAD_ABORTED' }))
    })
    req.on('error', fail)
  })
}

function safeDecodeHeaderFilename(raw) {
  if (!raw) return 'upload.bin'
  const str = String(raw)
  try {
    return decodeURIComponent(str)
  } catch {
    return str
  }
}

function normalizeVerifiedDevice(result) {
  if (!result) return null
  if (result.valid === false || result.ok === false || result.revoked === true) return null
  const dev = result.device && typeof result.device === 'object' ? result.device : result
  if (!dev || !dev.deviceId) return null
  return {
    deviceId: dev.deviceId,
    deviceName: dev.deviceName || 'Guest',
    workspaceId: dev.workspaceId || null,
  }
}

function extractBearerToken(req) {
  const auth = String(req.headers.authorization || '').trim()
  if (!auth) return null
  const match = /^Bearer\s+(.+)$/i.exec(auth)
  return match ? match[1].trim() : null
}

function certCoversSans(x509, hostIp, extraSans = []) {
  try {
    if (!hostIp || !x509.checkIP(hostIp)) return false
    for (const raw of extraSans) {
      if (typeof raw !== 'string' || !raw.trim()) continue
      const s = raw.trim()
      if (s.toUpperCase().startsWith('IP:')) {
        if (!x509.checkIP(s.slice(3).trim())) return false
      } else if (s.toUpperCase().startsWith('DNS:')) {
        if (!x509.checkHost(s.slice(4).trim())) return false
      } else if (!x509.checkIP(s)) return false
    }
    return true
  } catch {
    return false
  }
}

function collectLocalInterfaceSans() {
  try {
    return listCandidateInterfaces()
      .filter((c) => c && c.address && c.kind !== 'loopback' && (c.family === 'IPv4' || c.family === 4))
      .map((c) => 'IP:' + c.address)
  } catch {
    return []
  }
}

/**
 * Loads an existing persistent TOFU-TLS certificate when its SAN still covers
 * `hostIp` and every requested SAN (so switching LAN <-> Tailscale keeps the
 * same key and fingerprint), or generates and atomically persists a new
 * ECDSA P-256 cert (P0-3 / P0-5).
 */
export function loadOrCreatePersistentCert({ certPath, hostIp, extraSans = [], forceRotate = false }) {
  if (!forceRotate && certPath && fsSync.existsSync(certPath)) {
    try {
      const parsed = JSON.parse(fsSync.readFileSync(certPath, 'utf8'))
      if (
        parsed &&
        typeof parsed.keyPem === 'string' &&
        typeof parsed.certPem === 'string' &&
        typeof parsed.fingerprintSha256 === 'string'
      ) {
        const x509 = new crypto.X509Certificate(parsed.certPem)
        const validToMs = Date.parse(x509.validTo)
        const actualFp = computeCertFingerprintSha256(parsed.certPem)
        if (
          Number.isFinite(validToMs) &&
          validToMs - Date.now() > 24 * 60 * 60 * 1000 &&
          actualFp === parsed.fingerprintSha256 &&
          certCoversSans(x509, hostIp, extraSans)
        ) {
          return {
            keyPem: parsed.keyPem,
            certPem: parsed.certPem,
            fingerprintSha256: parsed.fingerprintSha256,
          }
        }
      }
    } catch {
      // Corrupt or mismatched persisted cert -> regenerate cleanly below.
    }
  }

  const fresh = generateSelfSignedCert({ hostIp, extraSans })
  if (certPath) {
    const dir = path.dirname(certPath)
    fsSync.mkdirSync(dir, { recursive: true })
    const tmp = `${certPath}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
    const payload = JSON.stringify({
      version: 1,
      host: hostIp,
      keyPem: fresh.keyPem,
      certPem: fresh.certPem,
      fingerprintSha256: fresh.fingerprintSha256,
      createdAt: new Date().toISOString(),
    }, null, 2)
    fsSync.writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 })
    fsSync.renameSync(tmp, certPath)
  }
  return fresh
}

function buildPublicAttachmentDescriptor(meta) {
  return {
    id: meta.id,
    safeOriginalName: meta.safeOriginalName || meta.filename || meta.storedName || meta.id,
    relativePath: meta.relativePath || null,
    sizeBytes: meta.sizeBytes ?? null,
    detectedKind: meta.detectedKind || null,
    mimeType: meta.mimeType || meta.mime || 'application/octet-stream',
    sha256: meta.sha256 || null,
    dimensions: meta.dimensions ?? null,
    persistedOnHost: true,
  }
}

/**
 * Clean EventEmitter-backed DSH workspace runtime adapter for standalone CLI
 * mode and deterministic dual-peer E2E testing.
 *
 * Enforces INV-1 (Host single authoritative append-only seq writer) and
 * maintains workspace-scoped attachment ownership separately from any
 * foreign-workspace attachments.
 */
export class InMemoryWorkspaceRuntime extends EventEmitter {
  constructor({
    workspaceId = 'ws-default',
    workspaceName = 'Default Workspace',
    workspaceDir = process.cwd(),
    toolExecutor = null,
    responseDelayMs = 15,
    streamChunks = true,
  } = {}) {
    super()
    this.workspaceId = workspaceId
    this.workspaceName = workspaceName
    this.workspaceDir = path.resolve(workspaceDir)
    this.toolExecutor = toolExecutor
    this.responseDelayMs = responseDelayMs
    this.streamChunks = streamChunks
    /** @type {Map<string, any>} */
    this.sessions = new Map()
    /** @type {Map<string, any>} */
    this.attachments = new Map()
    /** @type {Map<string, any>} */
    this.foreignAttachments = new Map()
    this.executedPrompts = []
  }

  _sessionSummary(session) {
    return {
      sessionId: session.sessionId,
      title: session.title,
      workspaceId: session.workspaceId,
      status: session.status,
      cold: Boolean(session.cold),
      coldHistoryLoaded: Boolean(session.coldHistoryLoaded),
      lastSeq: session.events.length,
      lastDurableSeq: session.events.length,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    }
  }

  listSessions() {
    return Array.from(this.sessions.values()).map((s) => this._sessionSummary(s))
  }

  getSession(sessionId) {
    const s = this.sessions.get(sessionId)
    return s ? this._sessionSummary(s) : null
  }

  getAllowedSessionIds() {
    return new Set(this.sessions.keys())
  }

  createSession({ sessionId, title, initialEvents = [] } = {}) {
    const sid = sessionId || `sess_${crypto.randomBytes(6).toString('hex')}`
    const now = new Date().toISOString()
    const session = {
      sessionId: sid,
      title: title || `Session ${this.sessions.size + 1}`,
      workspaceId: this.workspaceId,
      status: 'idle',
      createdAt: now,
      updatedAt: now,
      events: [],
      activeRun: null,
    }
    this.sessions.set(sid, session)
    for (const ev of initialEvents) {
      this.appendDurableEvent(sid, ev, { silent: true })
    }
    const summary = this._sessionSummary(session)
    this.emit('session/added', summary)
    return summary
  }

  getEventsAfter(sessionId, afterSeq = 0, limit = 200) {
    const session = this.sessions.get(sessionId)
    if (!session) return null
    const startSeq = Math.max(0, Number(afterSeq) || 0)
    const maxCount = Math.min(1000, Math.max(1, Number(limit) || 200))
    const matching = session.events.filter((ev) => ev.seq > startSeq)
    const slice = matching.slice(0, maxCount)
    return {
      sessionId,
      events: slice,
      lastSeq: session.events.length,
      lastDurableSeq: session.events.length,
      hasMore: matching.length > slice.length,
    }
  }

  appendDurableEvent(sessionId, eventInput, { silent = false } = {}) {
    const session = this.sessions.get(sessionId)
    if (!session) throw Object.assign(new Error(`Unknown session: ${sessionId}`), { status: 404, code: 'SESSION_NOT_FOUND' })
    const seq = session.events.length + 1
    const event = {
      ...eventInput,
      seq,
      sessionId,
      ts: eventInput.ts || new Date().toISOString(),
    }
    session.events.push(event)
    session.updatedAt = event.ts
    if (!silent) {
      this.emit('session/event', { sessionId, event })
    }
    return event
  }

  emitLiveChunk(sessionId, delta, extra = {}) {
    if (!this.sessions.has(sessionId)) return
    this.emit('assistant/live-chunk', {
      sessionId,
      delta: String(delta ?? ''),
      ts: new Date().toISOString(),
      ...extra,
    })
  }

  registerAttachment(sessionId, meta) {
    if (!this.sessions.has(sessionId)) {
      throw Object.assign(new Error(`Unknown session: ${sessionId}`), { status: 404, code: 'SESSION_NOT_FOUND' })
    }
    const id = meta.id || `att_${crypto.randomBytes(6).toString('hex')}`
    const record = {
      ...meta,
      id,
      workspaceId: this.workspaceId,
      sessionId,
    }
    this.attachments.set(id, record)
    return record
  }

  registerForeignAttachment(foreignWorkspaceId, foreignSessionId, meta) {
    const id = meta.id || `att_foreign_${crypto.randomBytes(6).toString('hex')}`
    const record = {
      ...meta,
      id,
      workspaceId: foreignWorkspaceId,
      sessionId: foreignSessionId,
    }
    this.foreignAttachments.set(id, record)
    return record
  }

  getAttachmentMeta(workspaceId, attachmentId) {
    if (workspaceId !== this.workspaceId) return null
    const rec = this.attachments.get(attachmentId)
    if (!rec) return null
    if (rec.workspaceId !== this.workspaceId) return null
    if (!this.sessions.has(rec.sessionId)) return null
    return rec
  }

  abortRunsByDevice(deviceId) {
    let aborted = 0
    for (const [sid, session] of this.sessions.entries()) {
      if (session.activeRun && !session.activeRun.finished && session.activeRun.deviceId === deviceId) {
        this.cancelSession(sid, { provenance: 'Host', reason: 'DEVICE_KICKED' })
        aborted += 1
      }
    }
    return aborted
  }

  abortAllRuns() {
    let aborted = 0
    for (const [sid, session] of this.sessions.entries()) {
      if (session.activeRun && !session.activeRun.finished) {
        this.cancelSession(sid, { provenance: 'Host', reason: 'EMERGENCY_STOP' })
        aborted += 1
      }
    }
    return aborted
  }

  async submitPrompt(sessionId, {
    text = '',
    provenance = 'Host',
    deviceId = null,
    deviceName = null,
    clientMsgId = null,
    attachments = [],
    toolCall = null,
  } = {}) {
    const session = this.sessions.get(sessionId)
    if (!session) throw Object.assign(new Error(`Unknown session: ${sessionId}`), { status: 404, code: 'SESSION_NOT_FOUND' })

    const userEvent = this.appendDurableEvent(sessionId, {
      role: 'user',
      kind: 'user_message',
      provenance,
      deviceId,
      deviceName,
      clientMsgId,
      text,
      attachments,
      sessionStatus: 'running',
    })
    this.executedPrompts.push({
      sessionId,
      seq: userEvent.seq,
      text,
      provenance,
      deviceId,
      deviceName,
      clientMsgId,
      attachments,
    })

    session.status = 'running'
    const abortController = new AbortController()
    const run = {
      abortController,
      deviceId,
      provenance,
      pendingTool: Boolean(toolCall),
      finished: false,
    }
    session.activeRun = run

    const execPromise = this._runTurn(session, run, {
      text,
      provenance,
      deviceId,
      deviceName,
      attachments,
      toolCall,
    }).catch((err) => {
      if (!run.finished && !abortController.signal.aborted) {
        run.finished = true
        if (session.activeRun === run) session.activeRun = null
        session.status = 'idle'
        this.appendDurableEvent(sessionId, {
          role: 'assistant',
          kind: 'assistant_error',
          provenance: 'Host',
          text: `Host execution error: ${err.message}`,
          sessionStatus: 'idle',
        })
      }
    })

    return { userEvent, execPromise }
  }

  async _runTurn(session, run, { text, provenance, deviceId, deviceName, attachments, toolCall }) {
    const { sessionId } = session
    const signal = run.abortController.signal
    let toolResult = null
    let replyText = ''

    const delay = (ms) => new Promise((resolve) => {
      if (ms <= 0 || signal.aborted) return resolve()
      const t = setTimeout(resolve, ms)
      signal.addEventListener('abort', () => {
        clearTimeout(t)
        resolve()
      }, { once: true })
    })

    if (typeof this.toolExecutor === 'function') {
      run.pendingTool = true
      toolResult = await this.toolExecutor({
        sessionId,
        text,
        provenance,
        deviceId,
        deviceName,
        attachments,
        toolCall,
        signal,
        workspaceDir: this.workspaceDir,
      })
      run.pendingTool = false
    } else if (toolCall && toolCall.name === 'write_file') {
      run.pendingTool = true
      await delay(toolCall.delayMs ?? this.responseDelayMs)
      if (!signal.aborted) {
        const rawRel = String(toolCall.relativePath || 'host-output.txt')
        if (path.isAbsolute(rawRel) || /^[a-zA-Z]:/.test(rawRel)) {
          throw new Error('Tool path must be relative to workspace')
        }
        const abs = path.resolve(this.workspaceDir, rawRel)
        if (!isWithinDir(this.workspaceDir, abs)) {
          throw new Error('Tool path escapes workspace')
        }
        await fs.mkdir(path.dirname(abs), { recursive: true })
        await fs.writeFile(abs, String(toolCall.content ?? ''), 'utf8')
        const safeRel = path.relative(this.workspaceDir, abs).split(path.sep).join('/')
        toolResult = { tool: 'write_file', relativePath: safeRel, bytes: Buffer.byteLength(String(toolCall.content ?? '')) }
      }
      run.pendingTool = false
    } else if (toolCall && toolCall.name === 'read_attachment') {
      run.pendingTool = true
      await delay(toolCall.delayMs ?? this.responseDelayMs)
      if (!signal.aborted) {
        const att = this.getAttachmentMeta(this.workspaceId, toolCall.attachmentId)
        if (!att) throw new Error('Attachment not found in workspace')
        const raw = await fs.readFile(att.filePath || att.absolutePath)
        toolResult = {
          tool: 'read_attachment',
          attachmentId: att.id,
          sizeBytes: raw.length,
          preview: raw.slice(0, 64).toString('utf8'),
        }
      }
      run.pendingTool = false
    } else {
      await delay(this.responseDelayMs)
    }

    if (signal.aborted || run.finished) return

    if (toolResult) {
      replyText = `[Host Executed for ${provenance}] ${JSON.stringify(toolResult)}`
    } else if (attachments && attachments.length > 0) {
      const names = attachments.map((a) => a.safeOriginalName || a.id).join(', ')
      replyText = `[Host Echo] Received "${text}" with attachments: ${names}`
    } else {
      replyText = `[Host Echo] ${text}`
    }

    if (this.streamChunks) {
      const mid = Math.max(1, Math.floor(replyText.length / 2))
      this.emitLiveChunk(sessionId, replyText.slice(0, mid), { reset: true })
      await delay(Math.min(10, this.responseDelayMs))
      if (signal.aborted || run.finished) return
      this.emitLiveChunk(sessionId, replyText.slice(mid), { reset: false })
    }

    run.finished = true
    if (session.activeRun === run) session.activeRun = null
    session.status = 'idle'
    this.appendDurableEvent(sessionId, {
      role: 'assistant',
      kind: 'assistant_message',
      provenance: 'Host',
      text: replyText,
      toolResult,
      sessionStatus: 'idle',
    })
  }

  cancelSession(sessionId, { provenance = 'Host', deviceId = null, deviceName = null } = {}) {
    const session = this.sessions.get(sessionId)
    if (!session) throw Object.assign(new Error(`Unknown session: ${sessionId}`), { status: 404, code: 'SESSION_NOT_FOUND' })
    const run = session.activeRun
    if (!run || run.finished) {
      return { ok: true, interrupted: false, outcome: 'IDLE' }
    }
    const outcome = run.pendingTool ? 'TOOL_OUTCOME_UNKNOWN' : 'CANCELLED'
    run.finished = true
    run.abortController.abort()
    session.activeRun = null
    session.status = 'idle'
    const event = this.appendDurableEvent(sessionId, {
      role: 'system',
      kind: 'cancelled',
      provenance,
      deviceId,
      deviceName,
      outcome,
      text: outcome === 'TOOL_OUTCOME_UNKNOWN'
        ? `Session interrupted mid-tool by [${provenance}]; tool outcome unknown (TOOL_OUTCOME_UNKNOWN).`
        : `Session interrupted by [${provenance}].`,
      sessionStatus: 'idle',
    })
    return { ok: true, interrupted: true, outcome, event }
  }
}

/**
 * Wraps real DSH 0.3.0-rc.4 Cordis services (`sessions`, `sessionQuery`, `sessionController`, `agents`)
 * matching verified `.scratch/asar` signatures (B07 / P0-2 / HYDROGEN-01):
 *  - `sessions.list()` called with 0 args and filtered strictly by workspace cwd/id so foreign workspaces NEVER leak.
 *  - `sessionQuery.listSessions()` optionally included for cold persisted sessions without waking cold agents.
 *  - `sessionController.prompt(request, abortSignal)` and `sessionController.cancel({ sessionId })`.
 *  - `agent.followup(userMessage)`, `agent.steer(userMessage)`, `agent.cancel(cause, { keepInbox })`.
 *  - Subscribes to `ctx.on('session/created')`, `ctx.on('session/event')`, `ctx.on('agent/assistant-stream')`.
 *  - NEVER calls deprecated `snapshotEvents()`, NEVER exposes host-wide `session/attachment` or `/api/file`.
 */
export function createCordisWorkspaceRuntime(ctx, workspaceId = 'ws-default', {
  workspaceName = 'DSH Workspace',
  workspaceDir = process.cwd(),
} = {}) {
  const getService = (key) => {
    if (!ctx) return null
    if (typeof ctx.get === 'function') {
      try { return ctx.get(key) ?? null } catch { return null }
    }
    try { return ctx[key] ?? null } catch { return null }
  }

  // R3-P0-1a: Do NOT early-return plain InMemoryWorkspaceRuntime when ctx supports get/on,
  // because Cordis 4 mounts async services (agents, sessionController) AFTER apply() at T=0!
  if (!ctx || (typeof ctx.get !== 'function' && typeof ctx.on !== 'function')) {
    return new InMemoryWorkspaceRuntime({ workspaceId, workspaceName, workspaceDir })
  }

  const resolvedWsDir = path.resolve(workspaceDir)
  const normWsDir = normalizePathForCompare(resolvedWsDir)
  const runtime = new InMemoryWorkspaceRuntime({ workspaceId, workspaceName, workspaceDir: resolvedWsDir })
  const disposers = []
  const mirroredNativeIds = new Set()
  const activeRunDevices = new Map() // sessionId -> deviceId
  const activeControllers = new Map() // sessionId -> { controller: AbortController, deviceId: string | null }
  const recentGuestPrompts = new Map() // sessionId -> Array<{ text: string, rawText: string, clientMsgId: string | null, ts: number }>

  const belongsToWorkspace = (item) => {
    if (!item || typeof item !== 'object') return false
    const itemWsId = item.workspaceId || item.header?.meta?.workspaceId || item.header?.workspaceId || item.meta?.workspaceId
    const itemCwd = item.header?.meta?.cwd || item.header?.cwd || item.meta?.cwd || item.cwd
    if (itemCwd) {
      const normItem = normalizePathForCompare(itemCwd)
      if (normItem === normWsDir || isWithinDir(resolvedWsDir, itemCwd)) return true
      return false
    }
    if (itemWsId) {
      return itemWsId === workspaceId
    }
    return false
  }

  const stripSystemReminderBlocks = (text) => {
    if (typeof text !== 'string') return ''
    return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '').trim()
  }

  const extractTextFromNativeEvent = (ev) => {
    if (!ev || typeof ev !== 'object') return ''
    let raw = ''
    if (typeof ev.text === 'string') raw = ev.text
    else if (typeof ev.data?.text === 'string') raw = ev.data.text
    else {
      const msg = ev.message || ev.data?.message || ev.data
      if (typeof msg?.text === 'string') raw = msg.text
      else {
        const content = ev.data?.content ?? ev.content ?? msg?.content
        if (typeof content === 'string') raw = content
        else if (Array.isArray(content)) {
          raw = content
            .filter((part) => part && typeof part.text === 'string')
            .map((part) => part.text)
            .join('')
        } else if (typeof ev.data?.output === 'string') {
          raw = ev.data.output
        }
      }
    }
    return stripSystemReminderBlocks(raw)
  }

  const FORWARDED_DSH_EVENT_TYPES = new Set([
    'user/message',
    'assistant/message',
    'assistant/attempt',
    'tool/result',
    'user',
    'assistant',
  ])

  const shouldSkipNativeEventType = (ev) => {
    // R3-P1-1: Never clutter Guest chat with raw system messages or internal log-only frames!
    const explicitRole = ev?.role || ev?.data?.role || ev?.message?.role
    if (explicitRole === 'system') return true
    const t = ev?.type
    if (typeof t !== 'string' || !t) return false
    if (
      t === 'system/message' ||
      t === 'request/header' ||
      t === 'request/context' ||
      t === 'turn/start' ||
      t === 'turn/end' ||
      t === 'step/start' ||
      t === 'step/end' ||
      t.startsWith('agent/inbox/')
    ) {
      return true
    }
    return !FORWARDED_DSH_EVENT_TYPES.has(t)
  }

  const origCreateSession = runtime.createSession.bind(runtime)

  const sessionIdOf = (item) => item?.id || item?.sessionId || item?.header?.id || item?.session?.header?.id || item?.session?.id || null
  const rawTitleOf = (item, sid) => item?.header?.title || item?.meta?.title || item?.title || ('Session ' + String(sid || '').slice(0, 8))

  const extractNativeImages = (ev) => {
    const content = ev?.data?.message?.content ?? ev?.data?.content ?? ev?.content ?? ev?.message?.content
    if (!Array.isArray(content)) return []
    const out = []
    for (const part of content) {
      if (part && part.type === 'image' && part.attachment && part.attachment.attachmentId) out.push(part.attachment)
    }
    return out
  }

  const registerNativeImage = (sid, ref) => {
    const id = ref?.attachmentId
    if (!id) return null
    if (!runtime.attachments.has(id)) {
      const meta = {
        id,
        workspaceId,
        sessionId: sid,
        safeOriginalName: ref.name || id,
        mimeType: ref.mediaType || 'application/octet-stream',
        detectedKind: ref.mediaType || 'image',
        sizeBytes: ref.bytes ?? null,
        dimensions: (ref.width && ref.height) ? { width: ref.width, height: ref.height } : null,
        width: ref.width,
        height: ref.height,
        fetchBuffer: async () => {
          const att = getService('attachments')
          if (!att || typeof att.readImage !== 'function') {
            throw Object.assign(new Error('attachments service unavailable'), { code: 'ATTACHMENT_UNAVAILABLE' })
          }
          const stored = await att.readImage(ref)
          return Buffer.from(stored.data)
        },
      }
      runtime.attachments.set(id, meta)
    }
    return id
  }

  const imageDescriptorsFor = (sid, images) => images.map((ref) => {
    registerNativeImage(sid, ref)
    return {
      id: ref.attachmentId,
      safeOriginalName: ref.name || ref.attachmentId,
      relativePath: null,
      sizeBytes: ref.bytes ?? null,
      detectedKind: ref.mediaType || 'image',
      mimeType: ref.mediaType || 'application/octet-stream',
      dimensions: (ref.width && ref.height) ? { width: ref.width, height: ref.height } : null,
      persistedOnHost: true,
    }
  })

  const projectNativeEvent = (ev) => {
    if (!ev || typeof ev !== 'object' || typeof ev.type !== 'string') return null
    if (shouldSkipNativeEventType(ev)) return null
    const role = ev.type === 'user/message' ? 'user' : ev.type === 'tool/result' ? 'tool' : ev.type === 'assistant/message' ? 'assistant' : null
    if (!role) return null
    const text = extractTextFromNativeEvent(ev)
    const images = extractNativeImages(ev)
    if (!text && images.length === 0 && role !== 'tool') return null
    const toolCall = (role === 'tool' && ev.toolCall) ? {
      id: ev.toolCall.id || ev.data?.toolCallId || null,
      name: ev.toolCall.name || ev.data?.toolName || null,
      outcome: ev.outcome || ev.data?.outcome || null,
    } : (role === 'tool' ? {
      id: ev.data?.toolCallId || null,
      name: ev.data?.toolName || null,
      outcome: ev.outcome || ev.data?.outcome || null,
    } : null)
    return {
      role,
      kind: ev.type === 'tool/result' ? 'tool_result' : (role === 'user' ? 'user_message' : 'assistant_message'),
      provenance: 'Host',
      clientMsgId: ev.data?.source?.rpcId || null,
      text,
      ...(toolCall ? { toolCall } : {}),
      images,
      attachments: images.map((ref) => ({
        id: ref.attachmentId,
        safeOriginalName: ref.name || ref.attachmentId,
        relativePath: null,
        sizeBytes: ref.bytes ?? null,
        detectedKind: ref.mediaType || 'image',
        mimeType: ref.mediaType || 'application/octet-stream',
        dimensions: (ref.width && ref.height) ? { width: ref.width, height: ref.height } : null,
        persistedOnHost: true,
      })),
      sessionStatus: 'idle',
    }
  }

  const syncLiveSessionObject = (liveSession) => {
    if (!liveSession || !belongsToWorkspace(liveSession)) return
    const sid = sessionIdOf(liveSession)
    if (!sid || runtime.sessions.has(sid)) return
    const title = rawTitleOf(liveSession, sid)
    const initialEvents = []
    if (typeof liveSession.deriveMessages === 'function') {
      try {
        const derived = liveSession.deriveMessages()
        if (Array.isArray(derived)) {
          for (const msg of derived) {
            if (!msg || msg.role === 'system') continue
            const cleanedText = extractTextFromNativeEvent(msg)
            const msgImages = extractNativeImages(msg)
            if (!cleanedText && msgImages.length === 0) continue
            const initial = {
              role: msg.role || 'assistant',
              kind: msg.role === 'user' ? 'user_message' : 'assistant_message',
              provenance: msg.provenance || 'Host',
              text: cleanedText,
            }
            if (msgImages.length > 0) {
              initial.images = msgImages
              initial.attachments = msgImages.map((ref) => ({ id: ref.attachmentId, safeOriginalName: ref.name || ref.attachmentId, detectedKind: ref.mediaType || 'image', mimeType: ref.mediaType || 'application/octet-stream', sizeBytes: ref.bytes ?? null, dimensions: (ref.width && ref.height) ? { width: ref.width, height: ref.height } : null, persistedOnHost: true }))
              for (const ref of msgImages) registerNativeImage(sid, ref)
            }
            initialEvents.push(initial)
          }
        }
      } catch {}
    }
    origCreateSession({ sessionId: sid, title, initialEvents })
    if (typeof liveSession.deriveMessages !== 'function') {
      const s = runtime.sessions.get(sid)
      if (s) { s.cold = true; s.coldHistoryLoaded = false }
    }
    mirroredNativeIds.add(sid)
  }

  let coldRefreshPromise = null
  const coldDiagnostics = { discovered: 0, hydratedSessions: 0, hydratedEvents: 0, crossWorkspaceBlocked: 0, lastRefreshAt: null }
  runtime.coldDiagnostics = coldDiagnostics

  const refreshColdSessions = () => {
    const sessionQuerySvc = getService('sessionQuery')
    if (!sessionQuerySvc || typeof sessionQuerySvc.listSessions !== 'function') return Promise.resolve()
    if (coldRefreshPromise) return coldRefreshPromise
    coldRefreshPromise = (async () => {
      try {
        const cold = await Promise.resolve(sessionQuerySvc.listSessions())
        coldDiagnostics.lastRefreshAt = new Date().toISOString()
        if (!Array.isArray(cold)) return
        for (const item of cold) {
          const hdr = item?.header ? item.header : item
          if (!belongsToWorkspace(hdr)) { coldDiagnostics.crossWorkspaceBlocked += 1; continue }
          syncLiveSessionObject(item)
          if (runtime.sessions.has(hdr?.id || item?.id)) coldDiagnostics.discovered += 1
        }
      } catch (err) {
        console.error('[dsh-live-share] cold session list failed:', err?.message || err)
      } finally {
        coldRefreshPromise = null
      }
    })()
    return coldRefreshPromise
  }
  runtime.refreshSessions = refreshColdSessions

  const hydrateSession = async (sid) => {
    const s = runtime.sessions.get(sid)
    if (!s) return null
    if (!s.cold || s.coldHistoryLoaded) return s
    const sq = getService('sessionQuery')
    if (!sq || typeof sq.readSession !== 'function') return s
    try {
      const snap = await Promise.resolve(sq.readSession(sid))
      const rawEvents = Array.isArray(snap?.events) ? snap.events : (Array.isArray(snap) ? snap : [])
      let count = 0
      for (const raw of rawEvents) {
        const projected = projectNativeEvent(raw)
        if (!projected) continue
        if (projected.images && projected.images.length > 0) {
          projected.attachments = imageDescriptorsFor(sid, projected.images)
        }
        runtime.appendDurableEvent(sid, projected, { silent: true })
        count += 1
      }
      coldDiagnostics.hydratedSessions += 1
      coldDiagnostics.hydratedEvents += count
      s.cold = false
      s.coldHistoryLoaded = true
      s.status = 'idle'
      return s
    } catch (err) {
      console.error('[dsh-live-share] cold session hydrate failed:', err?.message || err)
      return s
    }
  }
  runtime.hydrateSession = hydrateSession
  runtime.registerNativeImage = registerNativeImage

  const origListSessions = runtime.listSessions.bind(runtime)
  runtime.listSessions = () => {
    const sessionsSvc = getService('sessions')
    if (sessionsSvc && typeof sessionsSvc.list === 'function') {
      const listed = sessionsSvc.list() // Real DSH SessionStore.list() takes 0 args!
      if (Array.isArray(listed)) {
        for (const item of listed) {
          syncLiveSessionObject(item)
        }
      }
    }
    // Real DSH 0.3.0-rc.4: sessionQuery.listSessions() is async. Refresh cold sessions in background; never block listSessions().
    refreshColdSessions().catch((err) => console.error('[dsh-live-share] refreshColdSessions failed:', err?.message || err))
    return origListSessions()
  }

  // Eagerly discover already-open workspace sessions if sessions service is already mounted.
  runtime.listSessions()
  refreshColdSessions().catch((err) => console.error('[dsh-live-share] initial cold refresh failed:', err?.message || err))

  // P0-4: Guest "+ New Session" must create a real DSH Session (not an in-memory sess_* ghost).
  const origRuntimeCreateSession = runtime.createSession.bind(runtime)
  const createNativeDshSession = async (opts = {}) => {
    const controllerSvc = getService('sessionController')
    if (controllerSvc && typeof controllerSvc.create === 'function') {
      const created = await Promise.resolve(controllerSvc.create({
        cwd: resolvedWsDir,
        ...(opts.title ? { title: String(opts.title).slice(0, 120) } : {}),
      }))
      const newId = created?.sessionId || created?.session?.sessionId || created?.id
      if (newId) {
        const existing = runtime.sessions.get(newId)
        if (existing) return runtime._sessionSummary(existing)
        const title = opts.title || ('Session ' + String(newId).slice(0, 8))
        origRuntimeCreateSession({ sessionId: newId, title })
        mirroredNativeIds.add(newId)
        return runtime.getSession(newId)
      }
    }
    return origRuntimeCreateSession(opts)
  }
  runtime.createSessionWithinDsh = createNativeDshSession

  const formatPromptTextWithAttachments = (payload) => {
    const baseText = String(payload.text || '')
    const atts = Array.isArray(payload.attachments) ? payload.attachments.filter((a) => a && a.id) : []
    if (atts.length === 0) return baseText
    const lines = atts.map((a) => {
      const name = a.safeOriginalName || a.id
      const rel = a.relativePath || a.id
      const mime = a.mimeType || 'application/octet-stream'
      return `- ${name} (${rel}, ${mime})`
    })
    return baseText ? `${baseText}\n\n[Host Attachments]\n${lines.join('\n')}` : `[Host Attachments]\n${lines.join('\n')}`
  }

  const IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

  const buildNativePromptContent = async (fullText, attachments) => {
    const parts = []
    if (typeof fullText === 'string' && fullText.length > 0) {
      parts.push({ type: 'text', text: fullText })
    }
    const list = Array.isArray(attachments) ? attachments : []
    for (const a of list) {
      try {
        const id = a?.id || a?.attachmentId
        const stored = id ? runtime.attachments.get(id) : null
        const mimeRaw = String(a?.mimeType || a?.mime || stored?.mimeType || '').toLowerCase()
        const pathHint = String(a?.filePath || a?.absolutePath || stored?.filePath || stored?.absolutePath || '')
        const isImage = IMAGE_MIME_TYPES.has(mimeRaw) || /\.(?:png|jpe?g|gif|webp)$/i.test(pathHint) || stored?.detectedKind && ['png','jpeg','gif','webp'].includes(stored.detectedKind)
        if (!isImage) continue
        // Prefer native DSH attachment storage when available (P0-3: real ImageBlock, not a path).
        const nativeAtt = getService('attachments')
        if (nativeAtt && typeof nativeAtt.saveImage === 'function' && pathHint) {
          const mediaType = IMAGE_MIME_TYPES.has(mimeRaw) ? mimeRaw : (mimeRaw === 'image/jpg' ? 'image/jpeg' : 'image/png')
          if (IMAGE_MIME_TYPES.has(mediaType)) {
            const data = await fs.readFile(pathHint)
            try {
              const ref = await nativeAtt.saveImage({ data, mediaType, name: a.safeOriginalName || a.name || id || 'image' })
              if (ref?.attachmentId) {
                parts.push({ type: 'image', attachment: ref })
                continue
              }
            } catch (admErr) {
              console.error('[dsh-live-share] native saveImage fallback to encoded image:', admErr?.message || admErr)
            }
            parts.push({ type: 'image', mediaType, data: Buffer.from(data).toString('base64'), name: a.safeOriginalName || a.name || id || 'image' })
          }
        }
        const diskPath = pathHint
        if (typeof diskPath !== 'string' || !diskPath) continue
        const data = await fs.readFile(diskPath)
        const mediaType = IMAGE_MIME_TYPES.has(mimeRaw) ? mimeRaw : 'image/png'
        parts.push({
          type: 'image',
          mediaType,
          data: Buffer.from(data).toString('base64'),
          name: a.safeOriginalName || a.filename || id || 'image',
        })
      } catch (err) {
        console.error('[dsh-live-share] failed to read guest image attachment:', err?.message || err)
      }
    }
    if (parts.length === 0) parts.push({ type: 'text', text: fullText })
    return parts
  }

  const recordRecentGuestPrompt = (sessionId, { fullText, rawText, clientMsgId }) => {
    const now = Date.now()
    const list = (recentGuestPrompts.get(sessionId) || []).filter((item) => now - item.ts < 10_000)
    list.push({ text: fullText.trim(), rawText: String(rawText || '').trim(), clientMsgId: clientMsgId || null, ts: now })
    recentGuestPrompts.set(sessionId, list)
  }

  const isDuplicateRecentGuestEcho = (sessionId, text, clientMsgId) => {
    const now = Date.now()
    const list = recentGuestPrompts.get(sessionId)
    if (!list || list.length === 0) return false
    const clean = String(text || '').trim()
    for (let i = list.length - 1; i >= 0; i--) {
      const entry = list[i]
      if (now - entry.ts > 10_000) continue
      if (clientMsgId && entry.clientMsgId && entry.clientMsgId === clientMsgId) {
        list.splice(i, 1)
        return true
      }
      if (clean && (clean === entry.text || clean === entry.rawText)) {
        list.splice(i, 1)
        return true
      }
    }
    return false
  }

  const origSubmitPrompt = runtime.submitPrompt.bind(runtime)
  runtime.submitPrompt = async (sessionId, payload) => {
    if (typeof runtime.hydrateSession === 'function') {
      await runtime.hydrateSession(sessionId)
    }
    // R3-P0-1a: Lazy lookup of sessionController & agents on every prompt!
    const controllerSvc = getService('sessionController')
    const agentsSvc = getService('agents')
    const fullText = formatPromptTextWithAttachments(payload)

    if (controllerSvc && typeof controllerSvc.prompt === 'function') {
      const userEvent = runtime.appendDurableEvent(sessionId, {
        role: 'user',
        kind: 'user_message',
        provenance: payload.provenance || 'Guest',
        deviceId: payload.deviceId || null,
        deviceName: payload.deviceName || null,
        clientMsgId: payload.clientMsgId || null,
        text: payload.text || '',
        attachments: payload.attachments || [],
        sessionStatus: 'running',
      })
      recordRecentGuestPrompt(sessionId, { fullText, rawText: payload.text, clientMsgId: payload.clientMsgId })
      const abortController = new AbortController()
      activeControllers.set(sessionId, { controller: abortController, deviceId: payload.deviceId || null })
      activeRunDevices.set(sessionId, payload.deviceId || null)
      const promptContent = await buildNativePromptContent(fullText, payload.attachments)
      const request = {
        sessionId,
        content: promptContent,
        requestId: payload.clientMsgId || crypto.randomUUID(),
        mode: (payload.mode === 'steer' || payload.deliveryMode === 'steer') ? 'steer' : 'queue',
      }
      // Real DSH 0.3.0-rc.4 SessionController.prompt(request, signal: AbortSignal) calls signal.throwIfAborted()
      // and constructs MessageSource internally using request.requestId.
      const execPromise = Promise.resolve()
        .then(() => controllerSvc.prompt(request, abortController.signal))
        .then((res) => {
          activeControllers.delete(sessionId)
          activeRunDevices.delete(sessionId)
          const s = runtime.sessions.get(sessionId)
          if (s) s.status = 'idle'
          if (res && typeof res.text === 'string') {
            runtime.appendDurableEvent(sessionId, {
              role: 'assistant',
              kind: 'assistant_message',
              provenance: 'Host',
              text: res.text,
              sessionStatus: 'idle',
            })
          }
          return res
        })
        .catch((err) => {
          activeControllers.delete(sessionId)
          activeRunDevices.delete(sessionId)
          const s = runtime.sessions.get(sessionId)
          if (s) s.status = 'idle'
          const structuredError = {
            code: err?.code || 'HOST_EXECUTION_ERROR',
            message: err?.message || String(err),
            status: err?.status || 500,
            sessionId,
            at: new Date().toISOString(),
          }
          console.error('[dsh-live-share] structured host execution error:', JSON.stringify(structuredError))
          runtime.appendDurableEvent(sessionId, {
            role: 'assistant',
            kind: 'assistant_error',
            provenance: 'Host',
            text: `Host execution error (${structuredError.code}): ${structuredError.message}`,
            error: structuredError,
            sessionStatus: 'idle',
          })
          return { error: structuredError.message, errorCode: structuredError.code }
        })
      return { userEvent, execPromise }
    }

    if (agentsSvc && typeof agentsSvc.get === 'function') {
      const agent = agentsSvc.get(sessionId)
      if (agent && (typeof agent.followup === 'function' || typeof agent.steer === 'function')) {
        const userEvent = runtime.appendDurableEvent(sessionId, {
          role: 'user',
          kind: 'user_message',
          provenance: payload.provenance || 'Guest',
          deviceId: payload.deviceId || null,
          deviceName: payload.deviceName || null,
          clientMsgId: payload.clientMsgId || null,
          text: payload.text || '',
          attachments: payload.attachments || [],
          sessionStatus: 'running',
        })
        recordRecentGuestPrompt(sessionId, { fullText, rawText: payload.text, clientMsgId: payload.clientMsgId })
        activeRunDevices.set(sessionId, payload.deviceId || null)
        // R3-P0-1b: Valid DSH 0.3.0-rc.4 UserMessage shape!
        const userMessage = {
          id: crypto.randomUUID(),
          role: 'user',
          content: [{ type: 'text', text: fullText }],
          source: { kind: 'user' },
        }
        const isSteer = payload.mode === 'steer' || payload.deliveryMode === 'steer'
        const execPromise = Promise.resolve()
          .then(() => (isSteer && typeof agent.steer === 'function' ? agent.steer(userMessage) : agent.followup(userMessage)))
          .then((res) => {
            activeRunDevices.delete(sessionId)
            return res
          })
          .catch((err) => {
            activeRunDevices.delete(sessionId)
            const s = runtime.sessions.get(sessionId)
            if (s) s.status = 'idle'
            runtime.appendDurableEvent(sessionId, {
              role: 'assistant',
              kind: 'assistant_error',
              provenance: 'Host',
              text: `Host execution error: ${err?.message || String(err)}`,
              sessionStatus: 'idle',
            })
            return { error: err?.message || String(err) }
          })
        return { userEvent, execPromise }
      }
    }

    return origSubmitPrompt(sessionId, payload)
  }

  const origCancel = runtime.cancelSession.bind(runtime)
  runtime.cancelSession = (sessionId, meta) => {
    const active = activeControllers.get(sessionId)
    if (active) {
      active.controller.abort()
      activeControllers.delete(sessionId)
    }
    activeRunDevices.delete(sessionId)
    const controllerSvc = getService('sessionController')
    if (controllerSvc && typeof controllerSvc.cancel === 'function') {
      const res = controllerSvc.cancel({ sessionId })
      const accepted = res ? res.accepted !== false : true
      const outcome = res?.outcome || (accepted ? 'CANCELLED' : 'IDLE')
      const event = runtime.appendDurableEvent(sessionId, {
        role: 'system',
        kind: 'cancelled',
        provenance: meta?.provenance || 'Guest',
        deviceId: meta?.deviceId || null,
        deviceName: meta?.deviceName || null,
        outcome,
        text: `Session interrupted via DSH sessionController (${outcome}).`,
        sessionStatus: 'idle',
      })
      return { ok: true, accepted, interrupted: accepted, outcome, event }
    }

    const agentsSvc = getService('agents')
    if (agentsSvc && typeof agentsSvc.get === 'function') {
      const agent = agentsSvc.get(sessionId)
      if (agent && typeof agent.cancel === 'function') {
        agent.cancel({ kind: 'user' }, { keepInbox: true })
        const event = runtime.appendDurableEvent(sessionId, {
          role: 'system',
          kind: 'cancelled',
          provenance: meta?.provenance || 'Guest',
          deviceId: meta?.deviceId || null,
          deviceName: meta?.deviceName || null,
          outcome: 'CANCELLED',
          text: 'Session interrupted via DSH agent.cancel.',
          sessionStatus: 'idle',
        })
        return { ok: true, accepted: true, interrupted: true, outcome: 'CANCELLED', event }
      }
    }

    return origCancel(sessionId, meta)
  }

  const origAbortByDevice = runtime.abortRunsByDevice.bind(runtime)
  runtime.abortRunsByDevice = (deviceId) => {
    let count = origAbortByDevice(deviceId)
    for (const [sid, devId] of [...activeRunDevices.entries()]) {
      if (devId === deviceId) {
        runtime.cancelSession(sid, { provenance: 'Host', reason: 'DEVICE_KICKED' })
        count += 1
      }
    }
    return count
  }

  if (ctx && typeof ctx.on === 'function') {
    const offCreated = ctx.on('session/created', (payload) => {
      const sess = payload?.session || payload
      syncLiveSessionObject(sess)
    })
    if (typeof offCreated === 'function') disposers.push(offCreated)

    const offEvent = ctx.on('session/event', (arg1, arg2) => {
      // R2-P0-2: Real DSH 0.3.0-rc.4 emits 2 args `(session, event)`; also accept 1-arg `(payload)` mocks.
      const session = arg2 ? arg1 : arg1?.session
      const ev = arg2 || arg1?.event || arg1
      if (!ev || typeof ev !== 'object') return
      if (shouldSkipNativeEventType(ev)) return

      const sid = session?.id || session?.sessionId || arg1?.sessionId || ev.sessionId
      if (!sid) return
      if (!runtime.sessions.has(sid)) {
        if (session && belongsToWorkspace(session)) {
          syncLiveSessionObject(session)
        } else {
          return
        }
      }

      const clientMsgId = ev.data?.source?.rpcId || ev.source?.rpcId || ev.clientMsgId || null
      if (clientMsgId) {
        const existing = runtime.sessions.get(sid)?.events || []
        if (existing.some((x) => x.clientMsgId === clientMsgId)) return
      }

      let role = ev.role || ev.data?.role || ev.message?.role || null
      if (!role) {
        if (ev.type === 'user/message' || ev.type === 'user') role = 'user'
        else if (ev.type === 'tool/result') role = 'tool'
        else role = 'assistant'
      }
      if (role === 'system') return

      const text = extractTextFromNativeEvent(ev)
      const nativeImages = extractNativeImages(ev)
      if (!text && nativeImages.length === 0 && role !== 'tool') return

      // R3-P0-1b: Avoid duplicating Guest user turn when live Agent echoes user/message back via session/event!
      if (role === 'user' && isDuplicateRecentGuestEcho(sid, text, clientMsgId)) {
        return
      }

      const kind = ev.kind || (
        ev.type === 'tool/result'
          ? 'tool_result'
          : (role === 'user' ? 'user_message' : 'assistant_message')
      )
      const eventToAppend = {
        role,
        kind,
        provenance: ev.provenance || 'Host',
        deviceId: ev.deviceId || null,
        deviceName: ev.deviceName || null,
        clientMsgId,
        text,
        outcome: ev.outcome,
        sessionStatus: ev.sessionStatus || 'idle',
      }
      if (nativeImages.length > 0) {
        eventToAppend.images = nativeImages
        eventToAppend.attachments = imageDescriptorsFor(sid, nativeImages)
      }
      runtime.appendDurableEvent(sid, eventToAppend)
    })
    if (typeof offEvent === 'function') disposers.push(offEvent)

    const offStream = ctx.on('agent/assistant-stream', (payload) => {
      // R2-P0-3: Real DSH 0.3.0-rc.4 emits `{ frame, agent }`; also accept flat mock payloads.
      if (!payload || typeof payload !== 'object') return
      const sid = payload.agent?.session?.id || payload.frame?.sessionId || payload.sessionId || payload.agentId
      if (!sid || !runtime.sessions.has(sid)) return
      const frame = payload.frame
      if (frame && typeof frame === 'object') {
        const isStart = frame.kind === 'start'
        const delta = frame.chunk?.text ?? frame.delta ?? ''
        if (isStart || delta) {
          runtime.emitLiveChunk(sid, String(delta), { reset: isStart })
        }
        return
      }
      const delta = payload.delta ?? payload.text ?? payload.chunk ?? ''
      if (delta) {
        runtime.emitLiveChunk(sid, String(delta), { reset: Boolean(payload.reset) })
      }
    })
    if (typeof offStream === 'function') disposers.push(offStream)
  }

  runtime.dispose = () => {
    for (const d of disposers) {
      try { d() } catch {}
    }
    activeControllers.clear()
    activeRunDevices.clear()
    recentGuestPrompts.clear()
  }

  return runtime
}

/**
 * Host HTTPS + WSS live-share server enforcing:
 *  - FR-01: concrete bind IP (rejects 0.0.0.0 / ::) + persistent self-signed TOFU-TLS cert (P0-3)
 *  - FR-02: full workspace historical + new session auto-sync
 *  - FR-04: equal-permission prompt/cancel forwarding + scoped clientMsgId double-check dedup + rollback
 *  - FR-05: quarantined Host upload inbox (<workspace>/.dsh-live-inbox/<sid>/)
 *  - FR-06: workspace-scoped attachment proxy + server-side attachment ID resolution + metadata sanitization
 *  - FR-07: 256-bit one-time pairing + SHA-256 device token store outside shared workspace (P1-1, never ?token=)
 *  - FR-08: durable seq tail replay + event-ref oversize fallback + ephemeral live-chunk backpressure
 *  - FR-09: Host status + 4-step AtomicKillSwitch tracking WS + upload streams + ALL authenticated REST reqs
 *  - FR-10: mandatory protocolVersion handshake enforcement on both HTTP redeem & WS upgrade
 */
export class LiveShareHostService extends EventEmitter {
  constructor(options = {}) {
    super()
    this.host = validateBindHost(options.host)
    this.requestedPort = options.port ?? 0
    this.port = this.requestedPort
    this.controlHost = options.controlHost ? assertLoopbackControlHost(options.controlHost) : '127.0.0.1'
    this.requestedControlPort = options.controlPort ?? null
    this.controlPort = this.requestedControlPort

    this.workspaceId = options.workspaceId || 'ws-default'
    this.workspaceName = options.workspaceName || 'Shared Workspace'
    this.workspaceDir = path.resolve(options.workspaceDir || process.cwd())
    this.inboxSubdir = options.inboxSubdir || '.dsh-live-inbox'
    this.maxFileBytes = options.maxFileBytes ?? (20 * 1024 * 1024)
    this.maxDim = options.maxDim ?? 8192
    this.maxPixels = options.maxPixels ?? 25_000_000
    this.extraSans = options.extraSans || []

    this.wsOptions = {
      heartbeatMs: options.heartbeatMs ?? 2000,
      maxMissedPongs: options.maxMissedPongs ?? 2,
      softLimitBytes: options.softLimitBytes ?? (256 * 1024),
      hardLimitBytes: options.hardLimitBytes ?? (1024 * 1024),
      backpressureTimeoutMs: options.backpressureTimeoutMs ?? 5000,
    }

    this.runtime = options.runtime || new InMemoryWorkspaceRuntime({
      workspaceId: this.workspaceId,
      workspaceName: this.workspaceName,
      workspaceDir: this.workspaceDir,
    })

    // P1-1 / OPUS-05: Host state dir lives OUTSIDE shared workspace so Guest cannot tamper with pairing/cert store!
    if (options.stateDir) {
      this.stateDir = path.resolve(options.stateDir)
    } else if (options.storePath) {
      this.stateDir = path.dirname(path.resolve(options.storePath))
    } else {
      const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
      this.stateDir = path.join(dshHome, 'live-share', sanitizeDirSegment(this.workspaceId))
    }

    this.workspaceRegistry = options.workspaceRegistry || null

    const storePath = options.storePath ? path.resolve(options.storePath) : path.join(this.stateDir, 'pairing-store.json')
    this.certPath = options.certPath ? path.resolve(options.certPath) : path.join(this.stateDir, 'tls-cert.json')
    const idempotencyPath = options.idempotencyPath
      ? path.resolve(options.idempotencyPath)
      : path.join(this.stateDir, 'idempotency-ledger.json')

    // P0-3 / P0-5: one multi-SAN cert (all local LAN/Tailscale IPs + loopback) so switching
    // interfaces never rewrites the cert or breaks paired Guests' TOFU fingerprint.
    const allSans = Array.from(new Set([...(this.extraSans || []), ...collectLocalInterfaceSans()]))
    this.extraSans = allSans
    this.certPair = options.certPair || loadOrCreatePersistentCert({
      certPath: this.certPath,
      hostIp: this.host,
      extraSans: allSans,
    })

    this.store = new PairingAndRevocationStore({ persistPath: storePath })
    this.auditLog = []
    this.killSwitch = new AtomicKillSwitch({
      store: this.store,
      auditLogger: (entry) => this._recordAudit(entry),
      onKickDevice: (deviceId) => {
        if (typeof this.runtime.abortRunsByDevice === 'function') {
          this.runtime.abortRunsByDevice(deviceId)
        }
      },
      onEmergencyStop: () => {
        if (typeof this.runtime.abortAllRuns === 'function') {
          this.runtime.abortAllRuns()
        }
      },
    })
    this.idempotency = new IdempotencyLedger({ persistPath: idempotencyPath })
    this.quarantine = new UploadQuarantine({
      workspaceDir: this.workspaceDir,
      inboxSubdir: this.inboxSubdir,
      maxFileBytes: this.maxFileBytes,
      maxDim: this.maxDim,
      maxPixels: this.maxPixels,
    })
    this.attachmentProxy = new WorkspaceAttachmentProxy({
      workspaceId: this.workspaceId,
      getAllowedAttachmentMeta: (wsId, attId) => this.runtime.getAttachmentMeta(wsId, attId),
    })

    /** @type {Set<{ deviceId: string, deviceName: string, conn: LiveWebSocketConnection }>} */
    this.activeConnections = new Set()
    this.killed = false
    this.listening = false
    this.httpsServer = null
    this.controlServer = null
    this._runtimeListeners = []
    this.onBeforePromptDispatch = options.onBeforePromptDispatch || null
  }

  _recordAudit(entry) {
    const clean = {
      ts: entry?.ts || entry?.timestamp || new Date().toISOString(),
      action: entry?.action || entry?.type || 'audit',
      detail: {
        deviceId: entry?.deviceId ?? null,
        reason: entry?.reason ?? null,
        sessionId: entry?.sessionId ?? null,
        sizeBytes: entry?.sizeBytes ?? null,
        detectedKind: entry?.detectedKind ?? null,
        revokedCount: entry?.revokedCount ?? null,
        destroyedSockets: entry?.destroyedSockets ?? null,
        destroyedStreams: entry?.destroyedStreams ?? null,
      },
    }
    this.auditLog.push(clean)
    if (this.auditLog.length > 200) this.auditLog.shift()
    this.emit('audit', clean)
  }

  _attachRuntimeListeners() {
    this._detachRuntimeListeners()
    const onSessionAdded = (session) => {
      this._broadcastDurable({ type: 'session/added', session })
    }
    const onSessionEvent = ({ sessionId, event }) => {
      const sanitized = this.attachmentProxy.sanitizeSessionEvent(event, this.runtime.getAllowedSessionIds())
      this._broadcastDurable({ type: 'session/event', sessionId, event: sanitized })
    }
    const onLiveChunk = (chunk) => {
      this._broadcastEphemeral({
        type: 'live-chunk',
        eventType: 'assistant/live-chunk',
        sessionId: chunk.sessionId,
        delta: chunk.delta,
        reset: Boolean(chunk.reset),
        ts: chunk.ts,
      })
    }
    this.runtime.on('session/added', onSessionAdded)
    this.runtime.on('session/event', onSessionEvent)
    this.runtime.on('assistant/live-chunk', onLiveChunk)
    this._runtimeListeners = [
      ['session/added', onSessionAdded],
      ['session/event', onSessionEvent],
      ['assistant/live-chunk', onLiveChunk],
    ]
  }

  _detachRuntimeListeners() {
    for (const [ev, fn] of this._runtimeListeners) {
      this.runtime.off(ev, fn)
    }
    this._runtimeListeners = []
  }

  _broadcastDurable(payload) {
    // B05 / SONNET-03: Never evict healthy Guests on large durable events;
    // send compact event-ref when exceeding softLimitBytes so Guest fetches via HTTPS tail page!
    let outbound = payload
    if (payload && payload.type === 'session/event' && payload.event && typeof payload.event.seq === 'number') {
      const approxBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8')
      const eventRefLimit = Math.min(this.wsOptions.softLimitBytes, this.wsOptions.hardLimitBytes)
      if (approxBytes > eventRefLimit) {
        outbound = {
          type: 'event-ref',
          sessionId: payload.sessionId,
          seq: payload.event.seq,
        }
      }
    }
    for (const entry of this.activeConnections) {
      try {
        entry.conn.sendJson(outbound, { ephemeral: false })
      } catch {}
    }
  }

  _broadcastEphemeral(payload) {
    for (const entry of this.activeConnections) {
      try {
        entry.conn.sendJson(payload, { ephemeral: true })
      } catch {}
    }
  }

  _isDeviceStillAuthorized(token, deviceId) {
    if (this.killed) return false
    if (typeof this.killSwitch.isKilled === 'function' && this.killSwitch.isKilled()) return false
    if (typeof this.killSwitch.isEmergencyStopped === 'function' && this.killSwitch.isEmergencyStopped()) return false
    if (typeof this.killSwitch.isDeviceKilled === 'function' && this.killSwitch.isDeviceKilled(deviceId)) return false
    if (!this.killSwitch.canAcceptHandshake(deviceId)) return false
    const verified = normalizeVerifiedDevice(this.store.verifyDeviceToken(token))
    return Boolean(verified && verified.deviceId === deviceId)
  }

  _assertDeviceStillAuthorized(token, deviceId) {
    if (!this._isDeviceStillAuthorized(token, deviceId)) {
      const err = new Error('Device authorization revoked or host stopped.')
      err.status = this.killed ? 403 : 401
      err.code = this.killed ? 'HOST_STOPPED' : 'INVALID_OR_REVOKED_TOKEN'
      throw err
    }
  }

  _authenticateRequest(req, { requireProtocolVersion = false } = {}) {
    if (this.killed || (typeof this.killSwitch.isEmergencyStopped === 'function' && this.killSwitch.isEmergencyStopped())) {
      return { ok: false, status: 403, code: 'HOST_STOPPED', message: 'Host sharing has been stopped.' }
    }
    const verHeader = req.headers['x-dshls-protocol-version']
    if (requireProtocolVersion && verHeader === undefined) {
      return {
        ok: false,
        status: 426,
        code: 'PROTOCOL_VERSION_MISMATCH',
        message: `Missing required x-dshls-protocol-version header (host requires v${PROTOCOL_VERSION}).`,
      }
    }
    if (verHeader !== undefined && Number(verHeader) !== PROTOCOL_VERSION) {
      return {
        ok: false,
        status: 426,
        code: 'PROTOCOL_VERSION_MISMATCH',
        message: `Protocol version mismatch: host requires v${PROTOCOL_VERSION}, got v${verHeader}. Please upgrade dsh-live-share.`,
      }
    }
    const token = extractBearerToken(req)
    if (!token) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Missing Bearer device token.' }
    }
    const verified = normalizeVerifiedDevice(this.store.verifyDeviceToken(token))
    if (!verified || !this._isDeviceStillAuthorized(token, verified.deviceId)) {
      return { ok: false, status: 401, code: 'INVALID_OR_REVOKED_TOKEN', message: 'Device token is invalid or revoked.' }
    }
    return { ok: true, device: verified, token }
  }

  _trackActiveRequest(deviceId, req, res) {
    const trackFn = typeof this.killSwitch.trackRequest === 'function'
      ? (id, r) => this.killSwitch.trackRequest(id, r)
      : (id, r) => this.killSwitch.trackUploadStream(id, r)
    const untrackFn = typeof this.killSwitch.untrackRequest === 'function'
      ? (id, r) => this.killSwitch.untrackRequest(id, r)
      : (id, r) => this.killSwitch.untrackUploadStream(id, r)

    trackFn(deviceId, req)
    let untracked = false
    const release = () => {
      if (untracked) return
      untracked = true
      untrackFn(deviceId, req)
    }
    res.once('close', release)
    res.once('finish', release)
    return release
  }

  _resolveGuestAttachmentsOrThrow(rawAttachments) {
    if (rawAttachments === undefined || rawAttachments === null) return []
    if (!Array.isArray(rawAttachments)) {
      throw Object.assign(new Error('attachments must be an array of attachment IDs'), {
        status: 400,
        code: 'INVALID_ATTACHMENTS',
      })
    }
    const resolved = []
    for (const item of rawAttachments) {
      const id = typeof item === 'string'
        ? item.trim()
        : (item && typeof item === 'object' && typeof item.id === 'string' ? item.id.trim() : '')
      if (!id) {
        throw Object.assign(new Error('Each attachment reference must provide a valid server-issued attachment id'), {
          status: 403,
          code: 'CROSS_WORKSPACE_FORBIDDEN',
        })
      }
      const meta = this.runtime.getAttachmentMeta(this.workspaceId, id)
      if (!meta) {
        throw Object.assign(new Error(`Attachment "${id}" is unknown or outside the shared workspace`), {
          status: 403,
          code: 'CROSS_WORKSPACE_FORBIDDEN',
        })
      }
      resolved.push(buildPublicAttachmentDescriptor(meta))
    }
    return resolved
  }

  async _handleHttpsRequest(req, res) {
    let releaseTrackedRequest = null
    try {
      const url = new URL(req.url || '/', `https://${this.host}:${this.port}`)
      if (url.searchParams.has('token')) {
        return sendJson(res, 400, {
          error: 'TOKEN_IN_QUERY_FORBIDDEN',
          message: 'Passing credentials in URL query string (?token=) is strictly forbidden; use Authorization header.',
        })
      }

      const method = (req.method || 'GET').toUpperCase()
      const pathname = url.pathname

      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          protocolVersion: PROTOCOL_VERSION,
          killed: this.killed,
        })
      }

      if (method === 'POST' && pathname === '/api/pair/redeem') {
        if (this.killed) {
          return sendJson(res, 403, { error: 'HOST_STOPPED', message: 'Host sharing has been stopped.' })
        }
        const body = await readJsonBody(req)
        if (this.killed) {
          return sendJson(res, 403, { error: 'HOST_STOPPED', message: 'Host sharing has been stopped.' })
        }
        const clientProto = Number(body.protocolVersion)
        if (clientProto !== PROTOCOL_VERSION) {
          return sendJson(res, 426, {
            error: 'PROTOCOL_VERSION_MISMATCH',
            expected: PROTOCOL_VERSION,
            received: body.protocolVersion ?? null,
            message: `Protocol version mismatch: host requires v${PROTOCOL_VERSION}, client sent ${body.protocolVersion}. Please upgrade dsh-live-share.`,
          })
        }
        try {
          const redeemed = await Promise.resolve(this.store.redeemTicket(String(body.ticket || ''), {
            deviceName: String(body.deviceName || 'Guest-PC').slice(0, 80),
          }))
          if (!redeemed || !redeemed.deviceToken) {
            return sendJson(res, 401, { error: 'INVALID_OR_EXPIRED_TICKET', message: 'Pairing ticket is invalid, expired, or already used.' })
          }
          this._recordAudit({ action: 'pair_redeemed', deviceId: redeemed.deviceId })
          return sendJson(res, 200, {
            deviceId: redeemed.deviceId,
            deviceToken: redeemed.deviceToken,
            deviceName: redeemed.deviceName || String(body.deviceName || 'Guest-PC'),
            workspaceId: this.workspaceId,
            workspaceName: this.workspaceName,
            protocolVersion: PROTOCOL_VERSION,
          })
        } catch (err) {
          return sendJson(res, 401, {
            error: err.code || 'INVALID_OR_EXPIRED_TICKET',
            message: err.message || 'Pairing ticket rejected.',
          })
        }
      }

      // All remaining endpoints require authenticated Bearer deviceToken + active request kill-switch tracking (B01 / OPUS-01).
      const auth = this._authenticateRequest(req, { requireProtocolVersion: false })
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.code, message: auth.message })
      }
      const { device, token } = auth
      releaseTrackedRequest = this._trackActiveRequest(device.deviceId, req, res)

      if (method === 'GET' && pathname === '/api/sessions') {
        if (typeof this.runtime.refreshSessions === 'function') {
          await this.runtime.refreshSessions()
        }
        return sendJson(res, 200, {
          workspaceId: this.workspaceId,
          workspaceName: this.workspaceName,
          sessions: this.runtime.listSessions(),
        })
      }

      if (method === 'POST' && pathname === '/api/sessions') {
        const body = await readJsonBody(req)
        this._assertDeviceStillAuthorized(token, device.deviceId)
        let session
        if (typeof this.runtime.createSessionWithinDsh === 'function') {
          try {
            session = await this.runtime.createSessionWithinDsh({
              title: body.title ? String(body.title).slice(0, 120) : undefined,
            })
          } catch (err) {
            if (!res.headersSent) {
              return sendJson(res, 500, { error: 'SESSION_CREATE_FAILED', message: err?.message || String(err) })
            }
            return
          }
        } else {
          session = this.runtime.createSession({
            title: body.title ? String(body.title).slice(0, 120) : undefined,
          })
        }
        return sendJson(res, 201, { session })
      }

      const eventsMatch = /^\/api\/sessions\/([^/]+)\/events$/.exec(pathname)
      if (method === 'GET' && eventsMatch) {
        const sid = decodeURIComponent(eventsMatch[1])
        const afterSeq = Number(url.searchParams.get('afterSeq') ?? 0)
        const rawLimit = Number(url.searchParams.get('limit') ?? 200)
        const limit = Number.isFinite(rawLimit) ? Math.min(1000, Math.max(1, Math.floor(rawLimit))) : 200
        if (typeof this.runtime.hydrateSession === 'function') {
          await this.runtime.hydrateSession(sid)
        }
        const page = this.runtime.getEventsAfter(sid, afterSeq, limit)
        if (!page) {
          return sendJson(res, 404, { error: 'SESSION_NOT_FOUND', message: `Session not in shared workspace: ${sid}` })
        }
        const allowedSids = this.runtime.getAllowedSessionIds()
        const sanitizedEvents = page.events.map((evt) => this.attachmentProxy.sanitizeSessionEvent(evt, allowedSids))
        return sendJson(res, 200, {
          sessionId: sid,
          events: sanitizedEvents,
          lastDurableSeq: page.lastSeq,
          lastSeq: page.lastSeq,
          hasMore: page.hasMore,
        })
      }

      const promptMatch = /^\/api\/sessions\/([^/]+)\/prompt$/.exec(pathname)
      if (method === 'POST' && promptMatch) {
        const sid = decodeURIComponent(promptMatch[1])
        if (!this.runtime.getSession(sid)) {
          return sendJson(res, 404, { error: 'SESSION_NOT_FOUND', message: `Session not in shared workspace: ${sid}` })
        }
        const body = await readJsonBody(req)
        // B01: Re-check auth AFTER body arrives!
        this._assertDeviceStillAuthorized(token, device.deviceId)

        // B04 / HYDROGEN-06: clientMsgId is mandatory (>= 8 chars).
        const clientMsgId = typeof body.clientMsgId === 'string' ? body.clientMsgId.trim() : ''
        if (clientMsgId.length < MIN_CLIENT_MSG_ID_LEN) {
          return sendJson(res, 400, {
            error: 'INVALID_CLIENT_MSG_ID',
            message: `clientMsgId (string >= ${MIN_CLIENT_MSG_ID_LEN} chars) is required for idempotent prompt delivery.`,
          })
        }

        // B02 / OPUS-02: Accept attachment IDs ONLY and resolve strictly via Host workspace store!
        const verifiedAttachments = this._resolveGuestAttachmentsOrThrow(body.attachments)

        const text = typeof body.text === 'string' ? body.text : ''
        const toolCall = body.toolCall && typeof body.toolCall === 'object' ? body.toolCall : null

        // B04 / SONNET-02: Scope idempotency key by deviceId + sessionId + clientMsgId.
        const scopedKey = `${device.deviceId}:${sid}:${clientMsgId}`
        const check1 = this.idempotency.begin(scopedKey, {
          sessionId: sid,
          deviceId: device.deviceId,
          clientMsgId,
        })
        if (check1 && check1.duplicate) {
          const inProgress = Boolean(check1.inProgress || (check1.record && check1.record.status !== 'completed'))
          if (inProgress) {
            return sendJson(res, 409, {
              error: 'PROMPT_IN_PROGRESS',
              clientMsgId,
              message: 'A request with this clientMsgId is already in progress.',
            })
          }
          return sendJson(res, 200, {
            ok: true,
            duplicate: true,
            clientMsgId,
            result: check1.record?.result ?? null,
          })
        }

        try {
          if (typeof this.onBeforePromptDispatch === 'function') {
            await this.onBeforePromptDispatch({
              sessionId: sid,
              clientMsgId,
              attachments: verifiedAttachments,
              device,
            })
          }

          // B01: Re-check auth immediately BEFORE confirmAfterPrep + submitPrompt!
          this._assertDeviceStillAuthorized(token, device.deviceId)

          if (typeof this.idempotency.confirmAfterPrep === 'function') {
            const check2 = this.idempotency.confirmAfterPrep(scopedKey)
            if (!check2 || check2.allowed !== true || check2.duplicate === true) {
              const inProgress = Boolean(check2?.record && check2.record.status !== 'completed')
              if (inProgress) {
                return sendJson(res, 409, {
                  error: 'PROMPT_IN_PROGRESS',
                  clientMsgId,
                  message: 'A request with this clientMsgId is already in progress.',
                })
              }
              return sendJson(res, 200, {
                ok: true,
                duplicate: true,
                clientMsgId,
                result: check2?.record?.result ?? null,
              })
            }
          }

          const result = await this.runtime.submitPrompt(sid, {
            text,
            provenance: 'Guest',
            deviceId: device.deviceId,
            deviceName: device.deviceName,
            clientMsgId,
            attachments: verifiedAttachments,
            toolCall,
            mode: body.mode || undefined,
            deliveryMode: body.deliveryMode || undefined,
          })
          // Defense-in-depth: never allow background runtime execPromise to become an UnhandledPromiseRejection!
          if (result && result.execPromise && typeof result.execPromise.catch === 'function') {
            result.execPromise.catch(() => {})
          }

          this.idempotency.complete(scopedKey, { seq: result.userEvent.seq })
          return sendJson(res, 200, {
            ok: true,
            duplicate: false,
            clientMsgId,
            event: this.attachmentProxy.sanitizeSessionEvent(result.userEvent, this.runtime.getAllowedSessionIds()),
          })
        } catch (err) {
          // B04 / SONNET-02: Roll back non-completed idempotency entry so retries succeed instead of losing message!
          if (typeof this.idempotency.abort === 'function') {
            this.idempotency.abort(scopedKey)
          }
          throw err
        }
      }

      const cancelMatch = /^\/api\/sessions\/([^/]+)\/cancel$/.exec(pathname)
      if (method === 'POST' && cancelMatch) {
        const sid = decodeURIComponent(cancelMatch[1])
        if (!this.runtime.getSession(sid)) {
          return sendJson(res, 404, { error: 'SESSION_NOT_FOUND', message: `Session not in shared workspace: ${sid}` })
        }
        await readJsonBody(req)
        this._assertDeviceStillAuthorized(token, device.deviceId)
        const resCancel = this.runtime.cancelSession(sid, {
          provenance: 'Guest',
          deviceId: device.deviceId,
          deviceName: device.deviceName,
        })
        return sendJson(res, 200, resCancel)
      }

      const uploadMatch = /^\/api\/sessions\/([^/]+)\/uploads$/.exec(pathname)
      if (method === 'POST' && uploadMatch) {
        const sid = decodeURIComponent(uploadMatch[1])
        if (!this.runtime.getSession(sid)) {
          return sendJson(res, 404, { error: 'SESSION_NOT_FOUND', message: `Session not in shared workspace: ${sid}` })
        }
        // HYDROGEN-07: accept both x-dshls-filename (primary) and x-file-name (compat alias)
        const rawFileNameHeader = req.headers['x-dshls-filename'] || req.headers['x-file-name'] || 'upload.bin'
        const originalName = safeDecodeHeaderFilename(rawFileNameHeader)
        const declaredMime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim()

        this.killSwitch.trackUploadStream(device.deviceId, req)
        let buffer
        try {
          buffer = await readRawBodyWithCap(req, this.maxFileBytes)
        } finally {
          this.killSwitch.untrackUploadStream(device.deviceId, req)
        }

        // B01 / OPUS-01: Re-check auth AFTER body read and BEFORE saveBuffer!
        this._assertDeviceStillAuthorized(token, device.deviceId)

        let receipt
        try {
          receipt = await this.quarantine.saveBuffer({
            sessionId: sid,
            originalName,
            declaredMime,
            buffer,
          })
        } catch (err) {
          const status = err.status || (err.code === 'FILE_TOO_LARGE' ? 413 : 400)
          return sendJson(res, status, {
            error: err.code || 'UPLOAD_REJECTED',
            message: err.message || 'Upload rejected by quarantine.',
          })
        }

        // B01 + #46 residual b: Re-check auth immediately BEFORE registering attachment;
        // unlink the newly saved file if device was killed mid-saveBuffer so zero orphans remain!
        try {
          this._assertDeviceStillAuthorized(token, device.deviceId)
        } catch (authErr) {
          if (receipt?.absolutePath) {
            fs.unlink(receipt.absolutePath).catch(() => {})
          }
          throw authErr
        }

        const safeHeaders = this.quarantine.getSafeDownloadHeaders(receipt)
        this.runtime.registerAttachment(sid, {
          ...receipt,
          filePath: receipt.absolutePath,
          mimeType: receipt.mimeType || safeHeaders['Content-Type'] || declaredMime,
          mime: receipt.mimeType || safeHeaders['Content-Type'] || declaredMime,
          filename: receipt.safeOriginalName,
          headers: safeHeaders,
        })
        this._recordAudit({
          action: 'file_uploaded',
          deviceId: device.deviceId,
          sessionId: sid,
          sizeBytes: receipt.sizeBytes,
          detectedKind: receipt.detectedKind,
        })

        return sendJson(res, 201, {
          id: receipt.id,
          storedName: receipt.storedName,
          safeOriginalName: receipt.safeOriginalName,
          relativePath: receipt.relativePath,
          sizeBytes: receipt.sizeBytes,
          detectedKind: receipt.detectedKind,
          mimeType: receipt.mimeType || safeHeaders['Content-Type'] || declaredMime,
          sha256: receipt.sha256,
          dimensions: receipt.dimensions ?? null,
          persistedOnHost: true,
        })
      }

      // P1-2: Accept BOTH GET and HEAD on /api/attachments/:aid
      const attMatch = /^\/api\/attachments\/([^/]+)$/.exec(pathname)
      if ((method === 'GET' || method === 'HEAD') && attMatch) {
        const aid = decodeURIComponent(attMatch[1])
        await this.attachmentProxy.serveHttp(req, res, aid)
        return
      }

      return sendJson(res, 404, { error: 'NOT_FOUND', message: `Unknown route: ${method} ${pathname}` })
    } catch (err) {
      if (!res.headersSent && !res.destroyed) {
        const status = err.status || 500
        const extraHeaders = err.closeConnection ? { Connection: 'close' } : {}
        if (err.closeConnection) {
          req.resume()
        }
        sendJson(res, status, { error: err.code || 'INTERNAL_ERROR', message: err.message || 'Internal error' }, extraHeaders)
        if (err.closeConnection) {
          const killer = setTimeout(() => {
            try { req.socket?.destroy() } catch {}
          }, 250)
          killer.unref?.()
        }
      }
    } finally {
      if (releaseTrackedRequest) releaseTrackedRequest()
    }
  }

  _handleUpgrade(req, socket, head) {
    const rejectUpgrade = (status, statusText, bodyObj) => {
      const body = JSON.stringify(bodyObj)
      try {
        socket.write(
          `HTTP/1.1 ${status} ${statusText}\r\n` +
          'Content-Type: application/json; charset=utf-8\r\n' +
          'Cache-Control: private, no-store\r\n' +
          `Content-Length: ${Buffer.byteLength(body)}\r\n` +
          'Connection: close\r\n\r\n' +
          body,
        )
      } catch {}
      socket.destroy()
    }

    let url
    try {
      url = new URL(req.url || '/', `https://${this.host}:${this.port}`)
    } catch {
      return rejectUpgrade(400, 'Bad Request', { error: 'BAD_URL' })
    }

    if (url.pathname !== '/ws') {
      return rejectUpgrade(404, 'Not Found', { error: 'WS_PATH_NOT_FOUND' })
    }

    if (url.searchParams.has('token')) {
      return rejectUpgrade(400, 'Bad Request', {
        error: 'TOKEN_IN_QUERY_FORBIDDEN',
        message: 'Passing credentials in ?token= is forbidden.',
      })
    }

    // P1-2: Require x-dshls-protocol-version on /ws upgrade (reject missing OR mismatched with 426)!
    const auth = this._authenticateRequest(req, { requireProtocolVersion: true })
    if (!auth.ok) {
      const text = auth.status === 426 ? 'Upgrade Required' : (auth.status === 403 ? 'Forbidden' : 'Unauthorized')
      return rejectUpgrade(auth.status, text, { error: auth.code, message: auth.message })
    }

    const secKey = req.headers['sec-websocket-key']
    if (!secKey) {
      return rejectUpgrade(400, 'Bad Request', { error: 'MISSING_WS_KEY' })
    }

    const acceptKey = computeAcceptKey(secKey)
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`,
    )

    // B05 / SONNET-06: Enforce RFC 6455 client masking + 64 KiB inbound cap on Host WS!
    const wsConn = new LiveWebSocketConnection(socket, {
      isClient: false,
      requireMasked: true,
      maxFrameBytes: 64 * 1024,
      ...this.wsOptions,
      head,
    })

    const entry = {
      deviceId: auth.device.deviceId,
      deviceName: auth.device.deviceName,
      conn: wsConn,
    }
    this.activeConnections.add(entry)
    this.killSwitch.trackConnection(auth.device.deviceId, wsConn)

    const cleanup = () => {
      this.activeConnections.delete(entry)
      this.killSwitch.untrackConnection(auth.device.deviceId, wsConn)
    }
    wsConn.on('close', cleanup)
    wsConn.on('evicted', (info) => {
      this._recordAudit({ action: 'slow_consumer_evicted', deviceId: auth.device.deviceId, reason: info?.reason || 'backpressure' })
      this.emit('slow-consumer-evicted', { deviceId: auth.device.deviceId, info })
      cleanup()
    })
    wsConn.on('error', cleanup)

    wsConn.on('json', (data) => {
      if (!data || typeof data !== 'object') return
      if (data.type === 'ack' && typeof data.ackSeq === 'number') {
        this.emit('guest-ack', { deviceId: auth.device.deviceId, sessionId: data.sessionId, ackSeq: data.ackSeq })
      }
    })

    const sendReady = async () => {
      if (typeof this.runtime.refreshSessions === 'function') {
        try { await this.runtime.refreshSessions() } catch (err) { console.error('[dsh-live-share] refresh before ready failed:', err?.message || err) }
      }
      const rawReady = {
        type: 'ready',
        protocolVersion: PROTOCOL_VERSION,
        workspaceId: this.workspaceId,
        workspaceName: this.workspaceName,
        deviceId: auth.device.deviceId,
        deviceName: auth.device.deviceName,
        sessions: this.runtime.listSessions(),
        host: {
          home: process.env.HOME || process.env.USERPROFILE || '/host/home',
        },
      }
      const sanitizedReady = this.attachmentProxy.sanitizeHandshakePayload(rawReady)
      try { wsConn.sendJson(sanitizedReady, { ephemeral: false }) } catch {}
      this.emit('guest-connected', { deviceId: auth.device.deviceId, deviceName: auth.device.deviceName })
    }
    sendReady().catch((err) => console.error('[dsh-live-share] ready send failed:', err?.message || err))
  }

  async _handleControlRequest(req, res) {
    // OPUS-06: Enforce remoteAddress loopback IN ADDITION to Host & Origin checks!
    if (!remoteAddressIsLoopback(req) || !hostIsLoopback(req) || !originAllowedForLoopback(req)) {
      return sendJson(res, 403, { error: 'LOOPBACK_ONLY', message: 'Host control UI only accepts loopback requests.' })
    }
    try {
      const url = new URL(req.url || '/', `http://127.0.0.1:${this.controlPort || 8931}`)
      const method = (req.method || 'GET').toUpperCase()
      const pathname = url.pathname

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        return sendHtml(res, 200, renderHostControlHtml({ hostControlBaseUrl: '' }))
      }
      if (method === 'GET' && pathname === '/control/status') {
        return sendJson(res, 200, this.getStatus())
      }
      if (method === 'GET' && pathname === '/control/interfaces') {
        return sendJson(res, 200, { interfaces: listCandidateInterfaces() })
      }
      if (method === 'GET' && pathname === '/control/workspaces') {
        return sendJson(res, 200, { workspaces: this.listKnownWorkspaces(), activePath: this.workspaceDir })
      }
      if (method === 'POST' && pathname === '/control/workspace') {
        const body = await readJsonBody(req)
        const status = await this.setWorkspace(body)
        return sendJson(res, 200, status)
      }
      if (method === 'GET' && pathname === '/control/audit') {
        return sendJson(res, 200, { entries: this.getAuditLog() })
      }
      if (method === 'POST' && pathname === '/control/pairing') {
        const body = await readJsonBody(req)
        const pairing = this.createPairing({
          ttlMs: body.ttlMs ? Number(body.ttlMs) : 120_000,
          advertiseHost: body.advertiseHost || undefined,
        })
        return sendJson(res, 200, pairing)
      }
      if (method === 'POST' && pathname === '/control/rebind') {
        const body = await readJsonBody(req)
        const nextHost = validateBindHost(body.host)
        const nextPort = body.port !== undefined ? Number(body.port) : this.port
        const status = await this.rebind(nextHost, nextPort)
        return sendJson(res, 200, status)
      }
      if (method === 'POST' && pathname === '/control/restart') {
        const status = await this.restartSharing()
        return sendJson(res, 200, status)
      }
      const kickMatch = /^\/control\/devices\/([^/]+)\/kick$/.exec(pathname)
      if (method === 'POST' && kickMatch) {
        const deviceId = decodeURIComponent(kickMatch[1])
        const result = this.kickDevice(deviceId, 'host_ui_kick')
        return sendJson(res, 200, result)
      }
      if (method === 'POST' && pathname === '/control/emergency-stop') {
        const result = this.emergencyStop('host_ui_emergency_stop')
        return sendJson(res, 200, result)
      }
      return sendJson(res, 404, { error: 'NOT_FOUND' })
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, err.status || 400, { error: err.code || 'CONTROL_ERROR', message: err.message })
      }
    }
  }

  listKnownWorkspaces() {
    const out = []
    try {
      if (this.workspaceRegistry && typeof this.workspaceRegistry.list === 'function') {
        for (const w of this.workspaceRegistry.list()) {
          if (w && typeof w.path === 'string' && w.path) {
            out.push({ id: w.id || null, path: w.path, title: w.title || path.basename(w.path), active: normalizePathForCompare(w.path) === normalizePathForCompare(this.workspaceDir) })
          }
        }
      }
    } catch (err) {
      console.error('[dsh-live-share] workspaceRegistry.list failed:', err?.message || err)
    }
    if (!out.some((w) => w.active)) {
      out.unshift({ id: null, path: this.workspaceDir, title: this.workspaceName, active: true })
    }
    return out
  }

  async setWorkspace(target) {
    const raw = typeof target === 'object' && target ? (target.path || target.workspacePath || target.workspaceId) : target
    if (typeof raw !== 'string' || !raw.trim()) {
      throw Object.assign(new Error('workspace path is required'), { status: 400, code: 'INVALID_WORKSPACE' })
    }
    let nextDir = path.resolve(raw.trim())
    let nextName = path.basename(nextDir)
    if (this.workspaceRegistry && typeof this.workspaceRegistry.list === 'function') {
      const found = this.workspaceRegistry.list().find((w) => w && (w.id === raw || normalizePathForCompare(w.path) === normalizePathForCompare(nextDir)))
      if (found?.path) { nextDir = path.resolve(found.path); nextName = found.title || path.basename(found.path) }
    }
    try {
      const st = await fs.stat(nextDir)
      if (!st.isDirectory()) throw Object.assign(new Error('workspace path is not a directory'), { status: 400, code: 'INVALID_WORKSPACE' })
    } catch (err) {
      if (err.code === 'INVALID_WORKSPACE') throw err
      if (err.code === 'ENOENT') throw Object.assign(new Error('workspace path does not exist'), { status: 400, code: 'INVALID_WORKSPACE' })
      throw err
    }
    this.workspaceDir = nextDir
    this.workspaceName = nextName
    if (this.quarantine) this.quarantine.workspaceDir = nextDir
    if (this.runtime) {
      this.runtime.workspaceDir = nextDir
      this.runtime.workspaceName = nextName
    }
    this._reloadRuntimeForWorkspace()
    this._recordAudit({ action: 'workspace_changed', reason: nextName })
    return this.getStatus()
  }

  _reloadRuntimeForWorkspace() {
    if (!this.runtime) return
    // Drop in-memory session mirror; re-sync live sessions and cold sessions belongsToWorkspace filtered by new dir.
    const sessions = this.runtime.sessions
    if (sessions && typeof sessions.clear === 'function') sessions.clear()
    if (typeof this.runtime.listSessions === 'function') {
      try { this.runtime.listSessions() } catch (err) { console.error('[dsh-live-share] reload after workspace switch failed:', err?.message || err) }
      if (typeof this.runtime.refreshSessions === 'function') {
        this.runtime.refreshSessions().catch((err) => console.error('[dsh-live-share] reload cold after switch failed:', err?.message || err))
      }
    }
  }

  createPairing({ ttlMs = 120_000, advertiseHost, autoRebind = false } = {}) {
    if (this.killed) {
      throw Object.assign(new Error('Host has been emergency-stopped; restart sharing to re-enable.'), {
        code: 'HOST_STOPPED',
        status: 403,
      })
    }
    const targetHost = advertiseHost ? String(advertiseHost).trim() : this.host
    // P0-5: never hand out a pairing address that the current listener cannot serve.
    // A LAN IP chosen in the UI while the listener is bound to 127.0.0.1 yields an
    // unreachable pairing string. Fail with a precise code (or rebind when asked).
    if (targetHost !== this.host) {
      const localIfaces = listCandidateInterfaces()
      const isLocalConcrete = localIfaces.some((c) => c.address === targetHost)
      if (isLocalConcrete) {
        if (!autoRebind) {
          throw Object.assign(
            new Error(`Pairing address ${targetHost} is not the bound listener (${this.host}). Call /control/rebind first or pass autoRebind:true.`),
            { code: 'PAIRING_HOST_NOT_BOUND', status: 409, boundHost: this.host, requestedHost: targetHost },
          )
        }
      }
    }
    const ticketRes = this.store.createTicket({ ttlMs, workspaceId: this.workspaceId })
    const ticket = typeof ticketRes === 'string' ? ticketRes : ticketRes.ticket
    const pairingString = createPairingString({
      host: targetHost,
      port: this.port,
      fingerprintSha256: this.certPair.fingerprintSha256,
      ticket,
      protocolVersion: PROTOCOL_VERSION,
      workspaceName: this.workspaceName,
    })
    this._recordAudit({ action: 'pairing_created', reason: `ttl=${ttlMs}ms` })
    return {
      pairingString,
      ticket,
      host: targetHost,
      port: this.port,
      fingerprintSha256: this.certPair.fingerprintSha256,
      protocolVersion: PROTOCOL_VERSION,
      expiresAt: new Date(Date.now() + ttlMs).toISOString(),
    }
  }

  listConnectedDevices() {
    const counts = new Map()
    for (const entry of this.activeConnections) {
      counts.set(entry.deviceId, (counts.get(entry.deviceId) || 0) + 1)
    }
    const devices = this.store.listDevices()
    return devices.map((d) => ({
      ...d,
      revoked: d.revokedAt !== null && d.revokedAt !== undefined,
      activeSockets: counts.get(d.deviceId) || 0,
    }))
  }

  kickDevice(deviceId, reason = 'host_kick') {
    const res = this.killSwitch.kickDevice(deviceId, reason)
    if (typeof this.runtime.abortRunsByDevice === 'function') {
      this.runtime.abortRunsByDevice(deviceId)
    }
    for (const entry of Array.from(this.activeConnections)) {
      if (entry.deviceId === deviceId) {
        this.activeConnections.delete(entry)
      }
    }
    return res
  }

  emergencyStop(reason = 'host_emergency_stop') {
    this.killed = true
    const res = this.killSwitch.emergencyStopAll(reason)
    if (typeof this.runtime.abortAllRuns === 'function') {
      this.runtime.abortAllRuns()
    }
    this.activeConnections.clear()
    this.emit('emergency-stopped', res)
    return res
  }

  /**
   * Re-arms Host sharing after an emergency stop (B09 / HYDROGEN-03).
   * Previously revoked devices remain permanently revoked in PairingAndRevocationStore.
   */
  async restartSharing() {
    this.killed = false
    if (typeof this.killSwitch.rearm === 'function') {
      this.killSwitch.rearm()
    } else if (typeof this.killSwitch.resetKillState === 'function') {
      this.killSwitch.resetKillState()
    } else if (typeof this.killSwitch.resetForNewShare === 'function') {
      this.killSwitch.resetForNewShare()
    }
    if (!this.listening) {
      await this._startHttpsServer()
    }
    this._recordAudit({ action: 'sharing_restarted', reason: 'host_restart' })
    return this.getStatus()
  }

  /**
   * Rebinds the Host HTTPS/WSS server to a new concrete interface IP (B09 / HYDROGEN-03).
   */
  async rebind(newHost, newPort = this.requestedPort) {
    const validated = validateBindHost(newHost)
    const oldConnections = Array.from(this.activeConnections)
    for (const entry of oldConnections) {
      try { entry.conn.destroy() } catch {}
    }
    this.activeConnections.clear()

    await this._closeServer(this.httpsServer)
    this.httpsServer = null
    this.listening = false

    this.host = validated
    this.requestedPort = newPort
    this.certPair = loadOrCreatePersistentCert({
      certPath: this.certPath,
      hostIp: this.host,
      extraSans: this.extraSans,
    })

    await this._startHttpsServer()
    this._recordAudit({ action: 'host_rebound', reason: `${this.host}:${this.port}` })
    return this.getStatus()
  }

  getStatus() {
    return {
      listening: this.listening,
      killed: this.killed,
      host: this.host,
      port: this.port,
      controlUrl: this.controlServer ? `http://${this.controlHost}:${this.controlPort}/` : null,
      workspaceId: this.workspaceId,
      workspaceName: this.workspaceName,
      inboxSubdir: this.inboxSubdir,
      stateDir: this.stateDir,
      fingerprintSha256: this.certPair.fingerprintSha256,
      protocolVersion: PROTOCOL_VERSION,
      sessionCount: this.runtime.listSessions().length,
      activeSocketCount: this.activeConnections.size,
      coldHistoryCount: this.runtime.coldDiagnostics ? this.runtime.coldDiagnostics.hydratedEvents : 0,
      coldDiagnostics: this.runtime.coldDiagnostics || null,
      crossWorkspaceSessionCount: this.runtime.coldDiagnostics ? this.runtime.coldDiagnostics.crossWorkspaceBlocked : 0,
      devices: this.listConnectedDevices(),
    }
  }

  getAuditLog() {
    return this.auditLog.slice()
  }

  _closeServer(srv) {
    return new Promise((resolve) => {
      if (!srv) return resolve()
      try {
        srv.close(() => resolve())
        if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections()
      } catch {
        resolve()
      }
    })
  }

  async _startHttpsServer() {
    this.httpsServer = https.createServer({
      key: this.certPair.keyPem,
      cert: this.certPair.certPem,
    }, (req, res) => {
      this._handleHttpsRequest(req, res)
    })

    this.httpsServer.on('upgrade', (req, socket, head) => {
      this._handleUpgrade(req, socket, head)
    })

    await new Promise((resolve, reject) => {
      this.httpsServer.once('error', reject)
      this.httpsServer.listen(this.requestedPort, this.host, () => {
        this.httpsServer.off('error', reject)
        const addr = this.httpsServer.address()
        this.port = typeof addr === 'object' && addr ? addr.port : this.requestedPort
        this.listening = true
        resolve()
      })
    })
  }

  async start() {
    validateBindHost(this.host)
    this._attachRuntimeListeners()
    await this._startHttpsServer()

    if (this.requestedControlPort !== null && this.requestedControlPort !== undefined) {
      this.controlServer = http.createServer((req, res) => {
        this._handleControlRequest(req, res)
      })
      try {
        await new Promise((resolve, reject) => {
          this.controlServer.once('error', reject)
          this.controlServer.listen(this.requestedControlPort, this.controlHost, () => {
            this.controlServer.off('error', reject)
            const addr = this.controlServer.address()
            this.controlPort = typeof addr === 'object' && addr ? addr.port : this.requestedControlPort
            resolve()
          })
        })
      } catch (err) {
        // B09 / HYDROGEN-03: Never leak httpsServer if controlServer.listen fails (e.g. EADDRINUSE)!
        this.controlServer = null
        await this.stop()
        throw err
      }
    }

    return this.getStatus()
  }

  async stop() {
    this.listening = false
    this._detachRuntimeListeners()
    for (const entry of Array.from(this.activeConnections)) {
      try { entry.conn.destroy() } catch {}
    }
    this.activeConnections.clear()

    await Promise.all([
      this._closeServer(this.httpsServer),
      this._closeServer(this.controlServer),
    ])
    this.httpsServer = null
    this.controlServer = null
    if (typeof this.runtime?.dispose === 'function') {
      try { this.runtime.dispose() } catch {}
    }
  }
}
