/**
 * Guest Local Loopback Bridge (127.0.0.1 ONLY).
 *
 * Architectural invariant (INV-2 / AC-01):
 *   - ZERO imports or invocations of Guest's dsh-agent, dsh-session, or any other Guest plugin.
 *   - Serves the isolated Guest Pure Chat Dialog UI on 127.0.0.1.
 *   - Connects upstream to Host using mandatory SHA-256 TOFU-TLS certificate fingerprint pinning
 *     BEFORE writing a single byte of credentials or HTTP/WS payload (aborts with
 *     TLS_FINGERPRINT_MISMATCH on any MITM cert mismatch).
 *   - Persists pinned credentials locally for seamless auto-reconnect (G7=A).
 *   - Implements follow-first + lastDurableSeq tail-page gap-repair via CursorTracker (FR-08),
 *     event-ref oversize durable fallback (B05), single-flight guarded reconnect with jitter &
 *     explicit timeouts (B03/B06), and sticky user disconnect + explicit reconnect (P0-4).
 */
import http from 'node:http'
import tls from 'node:tls'
import net from 'node:net'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'

import {
  PROTOCOL_VERSION,
  EMPTY_SESSION_CURSOR,
  computeAcceptKey,
  LiveWebSocketConnection,
  CursorTracker,
} from './protocol.js'
import {
  parsePairingString,
  timingSafeEqualHex,
} from './security.js'
import { renderGuestDialogHtml } from './guest-dialog-html.js'

const MAX_LOCAL_JSON_BYTES = 1024 * 1024
const MAX_LOCAL_UPLOAD_BYTES = 64 * 1024 * 1024
const MAX_BACKFILL_PAGES = 50
const TERMINAL_HTTP_STATUSES = new Set([400, 401, 403, 426])
const TERMINAL_ERROR_CODES = new Set([
  'REVOKED_OR_UNAUTHORIZED',
  'INVALID_OR_REVOKED_TOKEN',
  'HOST_STOPPED',
  'TLS_FINGERPRINT_MISMATCH',
  'PROTOCOL_VERSION_MISMATCH',
])

function isTerminalError(err) {
  if (!err) return false
  if (TERMINAL_HTTP_STATUSES.has(err.status)) return true
  if (TERMINAL_ERROR_CODES.has(err.code)) return true
  return false
}

function normalizeFingerprint(fp) {
  return String(fp || '').trim().toLowerCase().replace(/[^0-9a-f]/g, '')
}

function computePeerFingerprintHex(peerCert) {
  if (!peerCert || !Buffer.isBuffer(peerCert.raw) || peerCert.raw.length === 0) {
    return null
  }
  return crypto.createHash('sha256').update(peerCert.raw).digest('hex')
}

export function verifyPeerCertFingerprint(peerCert, expectedFingerprintSha256) {
  const actualHex = computePeerFingerprintHex(peerCert)
  const expectedHex = normalizeFingerprint(expectedFingerprintSha256)
  if (!actualHex || !expectedHex || !timingSafeEqualHex(actualHex, expectedHex)) {
    const err = new Error(
      `Host TLS certificate fingerprint mismatch (expected ${expectedHex || 'none'}, got ${actualHex || 'missing'})`,
    )
    err.code = 'TLS_FINGERPRINT_MISMATCH'
    return err
  }
  return null
}

/**
 * Establishes a TLS socket to Host and verifies the peer certificate's raw DER SHA-256
 * fingerprint BEFORE resolving, guaranteeing zero credential leakage on MITM.
 */
export function connectPinnedTls({ host, port, fingerprintSha256, timeoutMs = 8000 }) {
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (err, sock) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(sock)
    }

    const socket = tls.connect({
      host,
      port: Number(port),
      servername: net.isIP(host) ? undefined : host,
      // rejectUnauthorized: false is ONLY permitted here because we strictly verify the
      // exact pinned SHA-256 fingerprint synchronously upon secureConnect BEFORE sending any data.
      rejectUnauthorized: false,
      checkServerIdentity: (_hostname, cert) => verifyPeerCertFingerprint(cert, fingerprintSha256) || undefined,
    })

    const timer = setTimeout(() => {
      const err = Object.assign(new Error(`Pinned TLS connect timeout to ${host}:${port}`), { code: 'TLS_CONNECT_TIMEOUT' })
      socket.destroy(err)
      done(err)
    }, timeoutMs)
    timer.unref?.()

    socket.once('secureConnect', () => {
      const peerCert = socket.getPeerCertificate(true)
      const mismatchErr = verifyPeerCertFingerprint(peerCert, fingerprintSha256)
      if (mismatchErr) {
        socket.destroy(mismatchErr)
        return done(mismatchErr)
      }
      done(null, socket)
    })

    socket.once('error', (err) => done(err))
    socket.once('close', () => {
      if (!settled) {
        done(Object.assign(new Error('TLS socket closed before secureConnect'), { code: 'TLS_CLOSED' }))
      }
    })
  })
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

function remoteAddressIsLoopback(req) {
  const addr = String(req?.socket?.remoteAddress || '').trim().toLowerCase()
  if (!addr) return false
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

function hostIsLoopback(req) {
  const host = String(req.headers.host || '').trim().toLowerCase()
  if (!host) return false
  const hostname = host.startsWith('[')
    ? host.slice(1, host.indexOf(']'))
    : host.split(':')[0]
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1'
}

function isLocalRequestAuthorized(req, token) {
  const headerToken = String(req.headers['x-dshls-local-token'] || '').trim()
  const a = Buffer.from(headerToken, 'utf8')
  const b = Buffer.from(String(token || ''), 'utf8')
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b)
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

function readJsonBody(req, maxBytes = MAX_LOCAL_JSON_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (c) => {
      total += c.length
      if (total > maxBytes) {
        reject(Object.assign(new Error('Body too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

function readRawBody(req, maxBytes = MAX_LOCAL_UPLOAD_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (c) => {
      total += c.length
      if (total > maxBytes) {
        reject(Object.assign(new Error('Upload too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

export class LiveShareClientBridge extends EventEmitter {
  constructor(options = {}) {
    super()
    this.listenHost = '127.0.0.1'
    this.requestedPort = options.listenPort ?? 0
    this.port = this.requestedPort
    this.statePath = options.statePath || null
    this.localAuthToken = options.localAuthToken ? String(options.localAuthToken) : null
    this.protocolVersion = options.protocolVersion ?? PROTOCOL_VERSION
    this.reconnectBaseMs = options.reconnectBaseMs ?? 200
    this.reconnectMaxMs = options.reconnectMaxMs ?? 30_000
    this.autoReconnect = options.autoReconnect !== false
    this.heartbeatMs = options.heartbeatMs ?? 2000
    this.maxMissedPongs = options.maxMissedPongs ?? 2
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 8000
    this.readyTimeoutMs = options.readyTimeoutMs ?? 15000
    this.requestTimeoutMs = options.requestTimeoutMs ?? 15000

    /** @type {{ host: string, port: number, fingerprintSha256: string, deviceId: string, deviceToken: string, deviceName: string, workspaceId: string, workspaceName: string, protocolVersion: number } | null} */
    this.credentials = null
    this.connected = false
    this.reconnecting = false
    this.revoked = false
    this.userDisconnected = false
    this.stopped = false
    this.reconnectAttempt = 0
    this.reconnectTimer = null

    this._connectGen = 0
    this._connectPromise = null
    /** @type {Set<tls.TLSSocket>} */
    this._inflightSockets = new Set()

    /** @type {LiveWebSocketConnection | null} */
    this.wsConn = null
    /** @type {http.Server | null} */
    this.httpServer = null
    /** @type {Set<http.ServerResponse>} */
    this.sseClients = new Set()

    /** @type {Map<string, any>} */
    this.sessions = new Map()
    /** @type {Map<string, { tracker: CursorTracker, events: any[], seqSet: Set<number>, lastDurableSeq: number, backfilling: boolean, buffer: any[] }>} */
    this.sessionCursors = new Map()
    this.lastReadyPayload = null
  }

  _ensureCursorState(sessionId) {
    let st = this.sessionCursors.get(sessionId)
    if (!st) {
      st = {
        tracker: new CursorTracker({ initialCursor: EMPTY_SESSION_CURSOR }),
        events: [],
        seqSet: new Set(),
        lastDurableSeq: EMPTY_SESSION_CURSOR,
        backfilling: false,
        needsRefetch: false,
        buffer: [],
      }
      this.sessionCursors.set(sessionId, st)
    }
    return st
  }

  _resetCursorState(sessionId) {
    const st = {
      tracker: new CursorTracker({ initialCursor: EMPTY_SESSION_CURSOR }),
      events: [],
      seqSet: new Set(),
      lastDurableSeq: EMPTY_SESSION_CURSOR,
      backfilling: false,
      needsRefetch: false,
      buffer: [],
    }
    this.sessionCursors.set(sessionId, st)
    return st
  }

  async _loadState() {
    if (!this.statePath) return null
    try {
      const raw = await fs.readFile(this.statePath, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && parsed.host && parsed.port && parsed.fingerprintSha256 && parsed.deviceToken) {
        this.credentials = parsed
        return parsed
      }
    } catch {}
    return null
  }

  async _saveState(creds) {
    if (!this.statePath) return
    await fs.mkdir(path.dirname(this.statePath), { recursive: true })
    const tmp = `${this.statePath}.${crypto.randomBytes(4).toString('hex')}.tmp`
    await fs.writeFile(tmp, JSON.stringify(creds, null, 2), { encoding: 'utf8', mode: 0o600 })
    await fs.rename(tmp, this.statePath)
  }

  _broadcastSse(eventName, data) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`
    for (const res of Array.from(this.sseClients)) {
      try {
        res.write(payload)
      } catch {
        this.sseClients.delete(res)
      }
    }
  }

  _markTerminal(err) {
    this.revoked = true
    this.reconnecting = false
    this.connected = false
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.emit('revoked', err)
    this._broadcastSse('revoked', { code: err?.code || 'REVOKED', message: err?.message || 'Connection terminated' })
    this._broadcastSse('status', this.getStatus())
  }

  getStatus() {
    return {
      url: this.httpServer ? `http://127.0.0.1:${this.port}/` : null,
      port: this.port,
      connected: this.connected,
      paired: Boolean(this.credentials),
      reconnecting: this.reconnecting,
      revoked: this.revoked,
      userDisconnected: this.userDisconnected,
      host: this.credentials?.host ?? null,
      hostPort: this.credentials?.port ?? null,
      fingerprintSha256: this.credentials?.fingerprintSha256 ?? null,
      deviceId: this.credentials?.deviceId ?? null,
      deviceName: this.credentials?.deviceName ?? null,
      workspaceId: this.credentials?.workspaceId ?? null,
      workspaceName: this.credentials?.workspaceName ?? null,
      protocolVersion: this.protocolVersion,
      sessionCount: this.sessions.size,
    }
  }

  /**
   * Executes a single HTTPS request over a freshly verified TOFU-TLS pinned socket
   * with explicit request timeout (B06). Rejects with TLS_FINGERPRINT_MISMATCH before
   * any HTTP headers or credentials leave the client.
   */
  async upstreamRequest({
    host,
    port,
    fingerprintSha256,
    method = 'GET',
    reqPath = '/',
    headers = {},
    body = null,
    useAuth = true,
    timeoutMs = this.requestTimeoutMs,
  }) {
    const targetHost = host || this.credentials?.host
    const targetPort = port || this.credentials?.port
    const targetFp = fingerprintSha256 || this.credentials?.fingerprintSha256
    if (!targetHost || !targetPort || !targetFp) {
      throw Object.assign(new Error('Guest bridge is not paired with a Host.'), { code: 'NOT_PAIRED', status: 400 })
    }

    const tlsSocket = await connectPinnedTls({
      host: targetHost,
      port: targetPort,
      fingerprintSha256: targetFp,
      timeoutMs: Math.min(this.handshakeTimeoutMs, timeoutMs),
    })

    if (this.stopped) {
      tlsSocket.destroy()
      throw Object.assign(new Error('Client bridge stopped'), { code: 'BRIDGE_STOPPED' })
    }

    this._inflightSockets.add(tlsSocket)
    const releaseSock = () => this._inflightSockets.delete(tlsSocket)
    tlsSocket.once('close', releaseSock)

    const reqHeaders = {
      'x-dshls-protocol-version': String(this.protocolVersion),
      ...headers,
    }
    if (useAuth) {
      if (!this.credentials?.deviceToken) {
        tlsSocket.destroy()
        throw Object.assign(new Error('Missing device token'), { code: 'NOT_PAIRED', status: 401 })
      }
      reqHeaders.Authorization = `Bearer ${this.credentials.deviceToken}`
    }

    let payloadBuf = null
    if (body !== null && body !== undefined) {
      payloadBuf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')
      reqHeaders['Content-Length'] = String(payloadBuf.length)
      if (!reqHeaders['Content-Type'] && !Buffer.isBuffer(body) && typeof body !== 'string') {
        reqHeaders['Content-Type'] = 'application/json; charset=utf-8'
      }
    }

    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (err, value) => {
        if (settled) return
        settled = true
        clearTimeout(reqTimer)
        releaseSock()
        if (err) reject(err)
        else resolve(value)
      }

      const pinnedAgent = new http.Agent({ keepAlive: false })
      pinnedAgent.createConnection = () => tlsSocket
      const req = http.request({
        host: targetHost,
        port: Number(targetPort),
        path: reqPath,
        method,
        headers: reqHeaders,
        agent: pinnedAgent,
      }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const raw = Buffer.concat(chunks)
          let json = null
          const ct = String(res.headers['content-type'] || '')
          if (ct.includes('application/json')) {
            try { json = JSON.parse(raw.toString('utf8')) } catch {}
          }
          finish(null, {
            status: res.statusCode || 500,
            headers: res.headers,
            body: raw,
            json,
          })
        })
        res.on('error', (err) => {
          tlsSocket.destroy()
          finish(err)
        })
      })

      const reqTimer = setTimeout(() => {
        const err = Object.assign(new Error(`Upstream request timed out (${method} ${reqPath})`), { code: 'UPSTREAM_TIMEOUT' })
        req.destroy(err)
        tlsSocket.destroy(err)
        finish(err)
      }, timeoutMs)
      reqTimer.unref?.()

      req.on('error', (err) => {
        tlsSocket.destroy()
        finish(err)
      })
      if (payloadBuf) req.write(payloadBuf)
      req.end()
    })
  }

  /**
   * Pairs with Host using a 256-bit one-time pairing string, locks TLS fingerprint (TOFU),
   * persists the issued Device Token locally, and establishes the live WSS channel.
   */
  async pair(pairingString, { deviceName = 'Guest-PC', connectWs = true } = {}) {
    const parsed = parsePairingString(pairingString)
    this.revoked = false
    this.userDisconnected = false

    const res = await this.upstreamRequest({
      host: parsed.host,
      port: parsed.port,
      fingerprintSha256: parsed.fingerprintSha256,
      method: 'POST',
      reqPath: '/api/pair/redeem',
      useAuth: false,
      body: {
        ticket: parsed.ticket,
        deviceName,
        protocolVersion: this.protocolVersion,
      },
    })

    if (res.status !== 200 || !res.json || !res.json.deviceToken) {
      const err = new Error(res.json?.message || res.json?.error || `Pairing failed with HTTP ${res.status}`)
      err.code = res.json?.error || 'PAIRING_FAILED'
      err.status = res.status
      throw err
    }

    this.credentials = {
      host: parsed.host,
      port: parsed.port,
      fingerprintSha256: parsed.fingerprintSha256,
      deviceId: res.json.deviceId,
      deviceToken: res.json.deviceToken,
      deviceName: res.json.deviceName || deviceName,
      workspaceId: res.json.workspaceId,
      workspaceName: res.json.workspaceName || parsed.workspaceName || 'Workspace',
      protocolVersion: res.json.protocolVersion || this.protocolVersion,
    }
    await this._saveState(this.credentials)
    this._broadcastSse('status', this.getStatus())

    if (connectWs) {
      await this.connectWebSocket()
    }
    return { ...this.credentials, deviceToken: '[redacted]' }
  }

  /**
   * Explicitly disconnects Guest and prevents auto-reconnect until `reconnect()` or `pair()` (P0-4 / SONNET-08).
   */
  disconnect() {
    this.userDisconnected = true
    this.reconnecting = false
    this._connectGen += 1
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.wsConn) {
      try { this.wsConn.close(1000, 'guest_disconnect') } catch {}
      this.wsConn = null
    }
    for (const sock of Array.from(this._inflightSockets)) {
      try { sock.destroy() } catch {}
    }
    this._inflightSockets.clear()
    this.connected = false
    this._broadcastSse('status', this.getStatus())
  }

  /**
   * Clears userDisconnected flag and reconnects using saved pinned credentials (P0-4).
   */
  async reconnect() {
    if (!this.credentials) {
      throw Object.assign(new Error('Not paired'), { code: 'NOT_PAIRED', status: 400 })
    }
    this.userDisconnected = false
    this.revoked = false
    return this.connectWebSocket()
  }

  /** P1-3: Forget saved pairing credentials and return to the unpaired state. */
  async unpair() {
    this.disconnect()
    this.credentials = null
    this.revoked = false
    this.userDisconnected = false
    this.sessions.clear()
    this.sessionCursors.clear()
    this._broadcastSse('status', this.getStatus())
    if (this.statePath) {
      try { await fs.unlink(this.statePath) } catch (err) {
        if (err?.code !== 'ENOENT') throw err
      }
    }
    return { ok: true, paired: false, connected: false }
  }

  /**
   * Single-flight guarded WebSocket connection over pinned TOFU-TLS with generation cancellation,
   * handshake/ready timeouts, and exception-safe follow-first + lastDurableSeq backfill (B03/B06).
   */
  connectWebSocket() {
    if (this._connectPromise) {
      return this._connectPromise
    }
    const gen = ++this._connectGen
    const p = this._doConnectWebSocket(gen).finally(() => {
      if (this._connectPromise === p) {
        this._connectPromise = null
      }
    })
    this._connectPromise = p
    return p
  }

  _isConnectCancelled(gen) {
    return this.stopped || this.revoked || this.userDisconnected || gen !== this._connectGen
  }

  async _doConnectWebSocket(gen) {
    if (!this.credentials) {
      throw Object.assign(new Error('Not paired'), { code: 'NOT_PAIRED' })
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.wsConn) {
      try { this.wsConn.destroy() } catch {}
      this.wsConn = null
    }

    const { host, port, fingerprintSha256, deviceToken } = this.credentials
    const tlsSocket = await connectPinnedTls({
      host,
      port,
      fingerprintSha256,
      timeoutMs: this.handshakeTimeoutMs,
    })

    if (this._isConnectCancelled(gen)) {
      tlsSocket.destroy()
      throw Object.assign(new Error('Connection cancelled'), { code: 'CONNECT_CANCELLED' })
    }
    this._inflightSockets.add(tlsSocket)
    tlsSocket.once('close', () => this._inflightSockets.delete(tlsSocket))

    const wsKey = crypto.randomBytes(16).toString('base64')
    const expectedAccept = computeAcceptKey(wsKey)

    const upgradeReq =
      'GET /ws HTTP/1.1\r\n' +
      `Host: ${host}:${port}\r\n` +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Key: ${wsKey}\r\n` +
      'Sec-WebSocket-Version: 13\r\n' +
      `Authorization: Bearer ${deviceToken}\r\n` +
      `x-dshls-protocol-version: ${this.protocolVersion}\r\n\r\n`

    const { leftover } = await new Promise((resolve, reject) => {
      let buf = Buffer.alloc(0)
      let settled = false
      const done = (err, val) => {
        if (settled) return
        settled = true
        clearTimeout(hsTimer)
        tlsSocket.off('data', onData)
        tlsSocket.off('error', onErr)
        tlsSocket.off('close', onClose)
        if (err) reject(err)
        else resolve(val)
      }
      const hsTimer = setTimeout(() => {
        const err = Object.assign(new Error('WS upgrade handshake timed out'), { code: 'WS_HANDSHAKE_TIMEOUT' })
        tlsSocket.destroy(err)
        done(err)
      }, this.handshakeTimeoutMs)
      hsTimer.unref?.()

      const onData = (chunk) => {
        buf = Buffer.concat([buf, chunk])
        const idx = buf.indexOf('\r\n\r\n')
        if (idx === -1) return
        const headerPart = buf.slice(0, idx).toString('utf8')
        const rest = buf.slice(idx + 4)
        const lines = headerPart.split('\r\n')
        const statusLine = lines[0] || ''
        const statusMatch = /^HTTP\/1\.1\s+(\d+)/.exec(statusLine)
        const statusCode = statusMatch ? Number(statusMatch[1]) : 500
        const hdrs = {}
        for (let i = 1; i < lines.length; i++) {
          const colon = lines[i].indexOf(':')
          if (colon > 0) {
            hdrs[lines[i].slice(0, colon).trim().toLowerCase()] = lines[i].slice(colon + 1).trim()
          }
        }
        if (statusCode !== 101) {
          let bodyJson = {}
          try { bodyJson = JSON.parse(rest.toString('utf8')) } catch {}
          const err = new Error(bodyJson.message || bodyJson.error || `WS upgrade rejected (${statusCode})`)
          err.status = statusCode
          err.code = bodyJson.error || (statusCode === 401 || statusCode === 403 ? 'REVOKED_OR_UNAUTHORIZED' : 'WS_UPGRADE_FAILED')
          tlsSocket.destroy()
          return done(err)
        }
        if (hdrs['sec-websocket-accept'] !== expectedAccept) {
          const err = Object.assign(new Error('Invalid Sec-WebSocket-Accept header'), { code: 'INVALID_WS_ACCEPT' })
          tlsSocket.destroy()
          return done(err)
        }
        done(null, { leftover: rest })
      }
      const onErr = (err) => done(err)
      const onClose = () => done(Object.assign(new Error('WS socket closed during handshake'), { code: 'WS_HANDSHAKE_CLOSED' }))
      tlsSocket.on('data', onData)
      tlsSocket.once('error', onErr)
      tlsSocket.once('close', onClose)
      tlsSocket.write(upgradeReq)
    })

    if (this._isConnectCancelled(gen)) {
      tlsSocket.destroy()
      throw Object.assign(new Error('Connection cancelled after handshake'), { code: 'CONNECT_CANCELLED' })
    }

    const wsConn = new LiveWebSocketConnection(tlsSocket, {
      isClient: true,
      heartbeatMs: this.heartbeatMs,
      maxMissedPongs: this.maxMissedPongs,
      initialBuffer: leftover && leftover.length > 0 ? leftover : null,
    })
    this.wsConn = wsConn

    for (const st of this.sessionCursors.values()) {
      st.backfilling = true
      st.buffer = []
    }

    let resolveReady
    let rejectReady
    let readySettled = false
    const readyPromise = new Promise((resolve, reject) => {
      resolveReady = (val) => {
        if (readySettled) return
        readySettled = true
        clearTimeout(readyTimer)
        resolve(val)
      }
      rejectReady = (err) => {
        if (readySettled) return
        readySettled = true
        clearTimeout(readyTimer)
        reject(err)
      }
    })
    const readyTimer = setTimeout(() => {
      const err = Object.assign(new Error('Timed out waiting for Host ready + backfill'), { code: 'WS_READY_TIMEOUT' })
      wsConn.destroy()
      rejectReady(err)
    }, this.readyTimeoutMs)
    readyTimer.unref?.()

    wsConn.on('json', (data) => {
      if (!data || typeof data !== 'object') return

      if (data.type === 'ready') {
        this.lastReadyPayload = data
        if (Array.isArray(data.sessions)) {
          const hostSids = new Set(data.sessions.map((s) => s.sessionId).filter(Boolean))
          // P1-fix: Drop stale cached sessions the Host no longer reports, so backfill
          // of a vanished session cannot fail the whole ready handshake (SESSION_NOT_FOUND).
          for (const sid of Array.from(this.sessions.keys())) {
            if (!hostSids.has(sid)) {
              this.sessions.delete(sid)
              this.sessionCursors.delete(sid)
            }
          }
          for (const s of data.sessions) {
            this.sessions.set(s.sessionId, s)
            let st = this._ensureCursorState(s.sessionId)
            // SONNET-11: If Host restarted with lower lastSeq for same sessionId, reset local cursor!
            const hostLast = typeof s.lastDurableSeq === 'number' ? s.lastDurableSeq : s.lastSeq
            if (typeof hostLast === 'number' && hostLast < st.tracker.logOffset) {
              st = this._resetCursorState(s.sessionId)
            }
            st.backfilling = true
          }
        }
        // B03 / SONNET-01 / HYDROGEN-04: Never leave backfill promise unhandled!
        // Reject with root-cause error BEFORE destroying wsConn so onDisconnect does not mask it.
        this._backfillAllSessions().then(
          () => resolveReady(data),
          (err) => {
            rejectReady(err)
            try { wsConn.destroy() } catch {}
          },
        )
        return
      }

      if (data.type === 'session/added' && data.session) {
        this.sessions.set(data.session.sessionId, data.session)
        this._ensureCursorState(data.session.sessionId)
        this.emit('session/added', data.session)
        this._broadcastSse('session/added', { session: data.session })
        return
      }

      // B05 / SONNET-03 + #48 residual: Oversize durable event notification -> fetch via HTTPS tail page;
      // if backfill is already running, mark needsRefetch so one follow-up backfill runs in finally!
      if (data.type === 'event-ref' && data.sessionId) {
        const sid = data.sessionId
        const st = this._ensureCursorState(sid)
        if (st.backfilling) {
          st.needsRefetch = true
        } else {
          this._backfillSession(sid).catch((err) => {
            this.emit('backfill-error', { sessionId: sid, error: err })
            if (this.wsConn === wsConn) wsConn.destroy()
          })
        }
        return
      }

      if (data.type === 'session/event' && data.event) {
        const sid = data.sessionId || data.event.sessionId
        const st = this._ensureCursorState(sid)
        if (st.backfilling) {
          st.buffer.push(data.event)
        } else {
          this._applyDurableEvents(sid, [data.event], { alreadyTracked: false })
        }
        return
      }

      if (data.type === 'live-chunk' || data.type === 'assistant/live-chunk') {
        const payload = {
          sessionId: data.sessionId,
          delta: data.delta || '',
          reset: Boolean(data.reset),
          ts: data.ts,
        }
        this.emit('assistant/live-chunk', payload)
        this._broadcastSse('assistant/live-chunk', payload)
      }
    })

    const onDisconnect = () => {
      if (!readySettled) {
        rejectReady(Object.assign(new Error('WS closed before ready/backfill completed'), { code: 'WS_CLOSED_BEFORE_READY' }))
      }
      if (this.wsConn !== wsConn) return
      this.wsConn = null
      this.connected = false
      this.emit('disconnected')
      this._broadcastSse('status', this.getStatus())
      if (!this.stopped && !this.revoked && !this.userDisconnected && this.autoReconnect && this.credentials) {
        this._scheduleReconnect()
      }
    }
    wsConn.once('close', onDisconnect)
    wsConn.once('error', onDisconnect)

    await readyPromise

    if (this._isConnectCancelled(gen)) {
      wsConn.destroy()
      if (this.wsConn === wsConn) this.wsConn = null
      throw Object.assign(new Error('Connection cancelled during backfill'), { code: 'CONNECT_CANCELLED' })
    }

    // B06 / SONNET-04: Only mark connected & reset reconnectAttempt AFTER ready + backfill succeed!
    this.connected = true
    this.reconnecting = false
    this.reconnectAttempt = 0
    this.emit('connected')
    this._broadcastSse('status', this.getStatus())
    return this.lastReadyPayload
  }

  async _backfillAllSessions() {
    const sids = Array.from(this.sessions.keys())
    try {
      for (const sid of sids) {
        await this._backfillSession(sid)
      }
      this.emit('synced', { sessionCount: sids.length })
      this._broadcastSse('status', this.getStatus())
    } finally {
      for (const st of this.sessionCursors.values()) {
        st.backfilling = false
      }
    }
  }

  async _backfillSession(sessionId) {
    const st = this._ensureCursorState(sessionId)
    st.backfilling = true
    try {
      const tailEvents = []
      let afterSeqOffset = st.tracker.logOffset
      let pages = 0
      while (true) {
        pages += 1
        if (pages > MAX_BACKFILL_PAGES) {
          const err = new Error(`Backfill pagination cap (${MAX_BACKFILL_PAGES} pages) exceeded for session ${sessionId}`)
          err.code = 'BACKFILL_PAGINATION_LIMIT'
          throw err
        }
        const res = await this.upstreamRequest({
          method: 'GET',
          reqPath: `/api/sessions/${encodeURIComponent(sessionId)}/events?afterSeq=${afterSeqOffset}&limit=500`,
        })
        // B03 / SONNET-01: Non-200 MUST throw (never break silently)!
        if (res.status !== 200 || !res.json) {
          const err = new Error(res.json?.message || res.json?.error || `Backfill HTTP ${res.status}`)
          err.status = res.status
          err.code = res.json?.error || 'BACKFILL_HTTP_ERROR'
          throw err
        }
        const pageEvents = Array.isArray(res.json.events) ? res.json.events : []
        tailEvents.push(...pageEvents)
        if (!res.json.hasMore || pageEvents.length === 0) break
        const nextOffset = pageEvents[pageEvents.length - 1].seq
        // P1-3: Detect a stuck pagination loop where the server repeats the same cursor.
        if (nextOffset <= afterSeqOffset) {
          const err = new Error(`Backfill cursor did not advance at page ${pages} for session ${sessionId}`)
          err.code = 'BACKFILL_CURSOR_STALLED'
          throw err
        }
        afterSeqOffset = nextOffset
      }

      // Copy buffered follow events without discarding them until reconciliation succeeds!
      const bufferedSnapshot = st.buffer.slice()
      const reconciled = st.tracker.reconcileFollowAndTail({
        lastDurableSeq: st.tracker.cursor,
        tailEvents,
        bufferedFollowEvents: bufferedSnapshot,
      })
      st.buffer.splice(0, bufferedSnapshot.length)
      this._applyDurableEvents(sessionId, reconciled, { alreadyTracked: true })
    } finally {
      st.backfilling = false
      if (st.needsRefetch && !this.stopped && !this.revoked && !this.userDisconnected) {
        st.needsRefetch = false
        this._backfillSession(sessionId).catch((err) => {
          this.emit('backfill-error', { sessionId, error: err })
          if (this.wsConn) this.wsConn.destroy()
        })
      }
    }
  }

  _applyDurableEvents(sessionId, events, { alreadyTracked = false } = {}) {
    if (!Array.isArray(events) || events.length === 0) return
    const st = this._ensureCursorState(sessionId)
    for (const evt of events) {
      if (typeof evt.seq !== 'number') continue
      if (!alreadyTracked) {
        const expected = st.tracker.nextExpectedSeq
        if (evt.seq < expected) continue
        if (evt.seq > expected) {
          st.buffer.push(evt)
          if (!st.backfilling) {
            this._backfillSession(sessionId).catch((err) => {
              this.emit('backfill-error', { sessionId, error: err })
              if (this.wsConn) this.wsConn.destroy()
            })
          }
          return
        }
        st.tracker.applyDurableEvent(evt)
      }
      if (st.seqSet.has(evt.seq)) continue
      st.seqSet.add(evt.seq)
      st.events.push(evt)
      st.lastDurableSeq = st.tracker.cursor
      const sess = this.sessions.get(sessionId)
      if (sess) {
        sess.lastSeq = Math.max(sess.lastSeq || 0, evt.seq)
        sess.lastDurableSeq = sess.lastSeq
        if (evt.sessionStatus) sess.status = evt.sessionStatus
      }
      this.emit('session/event', { sessionId, event: evt })
      this._broadcastSse('session/event', { sessionId, event: evt })
    }

    if (this.wsConn && st.tracker.logOffset > 0) {
      try {
        this.wsConn.sendJson({ type: 'ack', sessionId, ackSeq: st.tracker.logOffset }, { ephemeral: false })
      } catch {}
    }
  }

  _scheduleReconnect() {
    if (this.reconnectTimer || this.stopped || this.revoked || this.userDisconnected || !this.credentials) return
    this.reconnecting = true
    this._broadcastSse('status', this.getStatus())
    const expCap = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * (2 ** Math.min(this.reconnectAttempt, 10)))
    // Full jitter prevents thundering-herd lockstep reconnects while keeping minimum floor
    const delay = Math.max(25, Math.floor(Math.random() * expCap))
    this.reconnectAttempt += 1
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null
      if (this.stopped || this.revoked || this.userDisconnected || !this.credentials) return
      try {
        await this.connectWebSocket()
        this.emit('reconnected')
      } catch (err) {
        if (err && err.code === 'CONNECT_CANCELLED') return
        if (isTerminalError(err)) {
          this._markTerminal(err)
          return
        }
        this._scheduleReconnect()
      }
    }, delay)
    this.reconnectTimer.unref?.()
  }

  simulateNetworkDrop() {
    if (this.wsConn) {
      this.wsConn.destroy()
    }
  }

  async listSessions({ refresh = false } = {}) {
    if (refresh && this.credentials) {
      const res = await this.upstreamRequest({ method: 'GET', reqPath: '/api/sessions' })
      if (res.status === 200 && res.json && Array.isArray(res.json.sessions)) {
        for (const s of res.json.sessions) {
          this.sessions.set(s.sessionId, s)
          this._ensureCursorState(s.sessionId)
        }
      }
    }
    return Array.from(this.sessions.values())
  }

  async createSession({ title } = {}) {
    const res = await this.upstreamRequest({
      method: 'POST',
      reqPath: '/api/sessions',
      body: { title },
    })
    if (res.status !== 201 || !res.json?.session) {
      throw Object.assign(new Error(res.json?.message || `Create session failed (${res.status})`), { status: res.status })
    }
    const s = res.json.session
    this.sessions.set(s.sessionId, s)
    this._ensureCursorState(s.sessionId)
    return s
  }

  getSessionEvents(sessionId) {
    const st = this.sessionCursors.get(sessionId)
    return st ? st.events.slice() : []
  }

  getLastDurableSeq(sessionId) {
    const st = this.sessionCursors.get(sessionId)
    return st ? st.tracker.logOffset : 0
  }

  async sendPrompt(sessionId, { text = '', clientMsgId = null, attachments = [], toolCall = null } = {}) {
    const msgId = clientMsgId || `gm_${crypto.randomUUID()}`
    const safeAttachmentIds = Array.isArray(attachments)
      ? attachments.map((a) => (typeof a === 'string' ? { id: a } : { id: a?.id }))
      : []
    const res = await this.upstreamRequest({
      method: 'POST',
      reqPath: `/api/sessions/${encodeURIComponent(sessionId)}/prompt`,
      body: { text, clientMsgId: msgId, attachments: safeAttachmentIds, toolCall },
    })
    if (res.status !== 200) {
      const err = new Error(res.json?.message || res.json?.error || `Prompt failed (${res.status})`)
      err.status = res.status
      err.code = res.json?.error || 'PROMPT_FAILED'
      throw err
    }
    return res.json
  }

  async cancelSession(sessionId) {
    const res = await this.upstreamRequest({
      method: 'POST',
      reqPath: `/api/sessions/${encodeURIComponent(sessionId)}/cancel`,
      body: {},
    })
    if (res.status !== 200) {
      throw Object.assign(new Error(res.json?.message || `Cancel failed (${res.status})`), { status: res.status })
    }
    return res.json
  }

  async uploadFile(sessionId, { filename = 'upload.bin', mime = 'application/octet-stream', buffer }) {
    const raw = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '')
    const encodedName = encodeURIComponent(filename)
    const res = await this.upstreamRequest({
      method: 'POST',
      reqPath: `/api/sessions/${encodeURIComponent(sessionId)}/uploads`,
      headers: {
        'Content-Type': mime,
        'x-dshls-filename': encodedName,
        'x-file-name': encodedName,
      },
      body: raw,
    })
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      json: res.json,
    }
  }

  async fetchAttachment(attachmentId, { method = 'GET' } = {}) {
    return this.upstreamRequest({
      method,
      reqPath: `/api/attachments/${encodeURIComponent(attachmentId)}`,
    })
  }

  async _handleLocalRequest(req, res) {
    if (!remoteAddressIsLoopback(req) || !hostIsLoopback(req) || !originAllowedForLoopback(req)) {
      return sendJson(res, 403, { error: 'LOOPBACK_ONLY', message: 'Guest bridge accepts 127.0.0.1 loopback only.' })
    }
    if (this.localAuthToken && !isLocalRequestAuthorized(req, this.localAuthToken)) {
      return sendJson(res, 401, { error: 'LOCAL_AUTH_REQUIRED', message: 'Missing or invalid local bridge auth token.' })
    }
    try {
      const url = new URL(req.url || '/', `http://127.0.0.1:${this.port || 8932}`)
      const method = (req.method || 'GET').toUpperCase()
      const pathname = url.pathname

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const html = renderGuestDialogHtml({ bridgeBaseUrl: '' })
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Length': Buffer.byteLength(html),
        })
        res.end(html)
        return
      }

      if (method === 'GET' && pathname === '/local/status') {
        return sendJson(res, 200, this.getStatus())
      }

      if (method === 'GET' && pathname === '/local/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'private, no-store',
          Connection: 'keep-alive',
        })
        res.write(`event: status\ndata: ${JSON.stringify(this.getStatus())}\n\n`)
        this.sseClients.add(res)
        req.on('close', () => this.sseClients.delete(res))
        return
      }

      if (method === 'POST' && pathname === '/local/pair') {
        const body = await readJsonBody(req)
        const result = await this.pair(body.pairingString, { deviceName: body.deviceName || 'Guest-PC' })
        return sendJson(res, 200, result)
      }

      if (method === 'POST' && pathname === '/local/disconnect') {
        this.disconnect()
        return sendJson(res, 200, { ok: true, connected: false, userDisconnected: true })
      }

      if (method === 'POST' && pathname === '/local/reconnect') {
        await this.reconnect()
        return sendJson(res, 200, this.getStatus())
      }

      if (method === 'POST' && pathname === '/local/unpair') {
        await this.unpair()
        return sendJson(res, 200, { ok: true, paired: false, connected: false })
      }

      if (method === 'GET' && pathname === '/local/sessions') {
        const sessions = await this.listSessions({ refresh: false })
        return sendJson(res, 200, { sessions })
      }

      if (method === 'POST' && pathname === '/local/sessions') {
        const body = await readJsonBody(req)
        const session = await this.createSession({ title: body.title })
        return sendJson(res, 201, { session })
      }

      const eventsMatch = /^\/local\/sessions\/([^/]+)\/events$/.exec(pathname)
      if (method === 'GET' && eventsMatch) {
        const sid = decodeURIComponent(eventsMatch[1])
        const afterSeq = Number(url.searchParams.get('afterSeq') ?? 0)
        const all = this.getSessionEvents(sid).filter((e) => e.seq > afterSeq)
        const lastDurableSeq = this.getLastDurableSeq(sid)
        return sendJson(res, 200, { sessionId: sid, events: all, lastDurableSeq, lastSeq: lastDurableSeq })
      }

      const promptMatch = /^\/local\/sessions\/([^/]+)\/prompt$/.exec(pathname)
      if (method === 'POST' && promptMatch) {
        const sid = decodeURIComponent(promptMatch[1])
        const body = await readJsonBody(req)
        const result = await this.sendPrompt(sid, body)
        return sendJson(res, 200, result)
      }

      const cancelMatch = /^\/local\/sessions\/([^/]+)\/cancel$/.exec(pathname)
      if (method === 'POST' && cancelMatch) {
        const sid = decodeURIComponent(cancelMatch[1])
        const result = await this.cancelSession(sid)
        return sendJson(res, 200, result)
      }

      const uploadMatch = /^\/local\/sessions\/([^/]+)\/upload$/.exec(pathname)
      if (method === 'POST' && uploadMatch) {
        const sid = decodeURIComponent(uploadMatch[1])
        const raw = await readRawBody(req)
        const rawName = String(req.headers['x-dshls-filename'] || req.headers['x-file-name'] || 'upload.bin')
        let filename = 'upload.bin'
        try { filename = decodeURIComponent(rawName) } catch { filename = rawName }
        const mime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim()
        const out = await this.uploadFile(sid, { filename, mime, buffer: raw })
        return sendJson(res, out.status, out.json || { error: 'UPLOAD_FAILED' })
      }

      const attMatch = /^\/local\/attachments\/([^/]+)$/.exec(pathname)
      if ((method === 'GET' || method === 'HEAD') && attMatch) {
        const aid = decodeURIComponent(attMatch[1])
        const upstream = await this.fetchAttachment(aid, { method })
        // OPUS-07: Always enforce sandbox CSP + nosniff + attachment disposition on loopback bridge origin!
        const upstreamDisp = String(upstream.headers['content-disposition'] || '')
        const safeDisp = upstreamDisp.toLowerCase().startsWith('attachment')
          ? upstreamDisp
          : `attachment; filename="${aid.replace(/[^A-Za-z0-9._-]/g, '_')}.bin"`
        const outHeaders = {
          'Content-Type': upstream.headers['content-type'] || 'application/octet-stream',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Content-Disposition': safeDisp,
          'Content-Length': String(upstream.body.length),
        }
        res.writeHead(upstream.status, outHeaders)
        res.end(method === 'HEAD' ? undefined : upstream.body)
        return
      }

      return sendJson(res, 404, { error: 'NOT_FOUND' })
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, err.status || 500, { error: err.code || 'BRIDGE_ERROR', message: err.message })
      }
    }
  }

  async start({ autoConnect = true } = {}) {
    this.stopped = false
    await this._loadState()

    this.httpServer = http.createServer((req, res) => {
      this._handleLocalRequest(req, res)
    })

    await new Promise((resolve, reject) => {
      this.httpServer.once('error', reject)
      this.httpServer.listen(this.requestedPort, this.listenHost, () => {
        this.httpServer.off('error', reject)
        const addr = this.httpServer.address()
        this.port = typeof addr === 'object' && addr ? addr.port : this.requestedPort
        resolve()
      })
    })

    if (autoConnect && this.credentials && !this.revoked && !this.userDisconnected) {
      try {
        await this.connectWebSocket()
      } catch (err) {
        if (isTerminalError(err)) {
          this._markTerminal(err)
        } else if (this.autoReconnect) {
          this._scheduleReconnect()
        }
      }
    }

    return this.getStatus()
  }

  async stop() {
    this.stopped = true
    this._connectGen += 1
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.wsConn) {
      try { this.wsConn.destroy() } catch {}
      this.wsConn = null
    }
    for (const sock of Array.from(this._inflightSockets)) {
      try { sock.destroy() } catch {}
    }
    this._inflightSockets.clear()
    for (const res of Array.from(this.sseClients)) {
      try { res.end() } catch {}
    }
    this.sseClients.clear()
    await new Promise((resolve) => {
      if (!this.httpServer) return resolve()
      try {
        this.httpServer.close(() => resolve())
        if (typeof this.httpServer.closeAllConnections === 'function') this.httpServer.closeAllConnections()
      } catch {
        resolve()
      }
    })
    this.httpServer = null
    this.connected = false
    this.reconnecting = false
  }
}
