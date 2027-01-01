#!/usr/bin/env node
// Host-side self-test: pair a temporary guest bridge to the running real-DSH host,
// create a session, send a prompt, wait for a real assistant reply (no [Host Echo]).
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LiveShareClientBridge } from '../src/client-bridge.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CONTROL = Number(process.env.DSHLS_CONTROL_PORT || 8931)

function httpJson({ port, path: p, method = 'GET', body, headers = {} }) {
  return new Promise((resolve, reject) => {
    const isRaw = Buffer.isBuffer(body)
    const data = body === undefined ? null : (isRaw ? body : Buffer.from(JSON.stringify(body)))
    const ct = isRaw ? (headers['Content-Type'] || 'application/octet-stream') : 'application/json'
    const sendHeaders = { ...headers, 'Content-Type': ct, Host: '127.0.0.1:' + port, Origin: 'http://127.0.0.1:' + port, ...(data ? { 'Content-Length': data.length } : {}) }
    const req = http.request({ hostname: '127.0.0.1', port, path: p, method, headers: sendHeaders }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => t += c); res.on('end', () => { let j = null; try { j = JSON.parse(t) } catch {}; resolve({ status: res.statusCode, json: j, text: t }) })
    })
    req.on('error', reject); if (data) req.write(data); req.end()
  })
}

async function main() {
  const mode = process.argv[2] || 'text'
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dshls-selftest-'))
  const ctl = await httpJson({ port: CONTROL, path: '/control/pairing', method: 'POST', body: { ttlMs: 120000 } })
  if (!ctl.json?.pairingString) throw new Error('no pairing string: ' + ctl.text.slice(0, 200))
  const bridge = new LiveShareClientBridge({ listenPort: 0, statePath: path.join(stateDir, 'state.json'), autoReconnect: false })
  await bridge.start({ autoConnect: false })
  await bridge.pair(ctl.json.pairingString, { deviceName: 'HostSelfTest', connectWs: true })
  for (let i = 0; i < 40 && !bridge.connected; i++) await new Promise((r) => setTimeout(r, 500))
  console.log('CONNECTED=' + bridge.connected)
  if (!bridge.connected) throw new Error('not connected')
  const s = await bridge.createSession({ title: 'HostSelfTest' })
  const sid = s.sessionId
  console.log('SID=' + sid)
  let attachments = []
  if (mode === 'image') {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    const up = await httpJson({ port: bridge.port, path: '/local/sessions/' + encodeURIComponent(sid) + '/upload', method: 'POST', body: png, headers: { 'Content-Type': 'image/png', 'x-dshls-filename': 'selftest.png', 'Content-Length': png.length } })
    console.log('UPLOAD=' + up.status + ' ' + JSON.stringify(up.json && { id: up.json.id, detectedKind: up.json.detectedKind, dimensions: up.json.dimensions }))
    if (up.json?.id) attachments = [up.json.id]
  }
  const text = mode === 'image'
    ? 'Describe the attached 1x1 image in one short sentence.'
    : 'Do not call any tools. Reply with exactly one line: SELFTEST_REAL_MODEL_OK'
  await bridge.sendPrompt(sid, { text, attachments, clientMsgId: 'st_' + Date.now() })
  console.log('PROMPT_SENT')
  let reply = null
  for (let i = 0; i < 60; i++) {
    const evs = bridge.getSessionEvents(sid)
    const hit = evs.find((e) => e.role === 'assistant')
    if (hit) { reply = hit; break }
    await new Promise((r) => setTimeout(r, 3000))
  }
  if (reply) {
    console.log('REPLY=' + JSON.stringify({ seq: reply.seq, kind: reply.kind, text: String(reply.text || '').slice(0, 300) }))
  } else {
    const evs = bridge.getSessionEvents(sid)
    console.log('TIMEOUT_NO_REPLY events=' + evs.length + ' ' + JSON.stringify(evs.map((e) => ({ seq: e.seq, role: e.role, kind: e.kind, text: String(e.text || '').slice(0, 120) }))))
  }
  await bridge.stop()
  process.exit(reply && !String(reply.text).includes('[Host Echo]') ? 0 : 2)
}
main().catch((e) => { console.error('SELFTEST_FATAL', e && e.message || e); process.exit(1) })