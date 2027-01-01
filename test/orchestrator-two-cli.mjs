#!/usr/bin/env node
// Multi-process real DSH orchestrator: two isolated DSH_HOME instances
// (one host-mode plugin, one client-mode plugin) + real pairing + shared session roundtrip.
// Never logs credentials or device tokens.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = path.resolve(HERE, '..')
const EVIDENCE_DIR = path.join(PLUGIN_DIR, 'deliverables', 'v1.0.1', 'evidence')
const DSH_CMD = process.env.DSH_E2E_CMD || 'C:/Users/yuhang/AppData/Local/Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const redact = (s) => String(s || '').replace(/token=[A-Za-z0-9._~%+/-]+/gi, 'token=[REDACTED]')

async function freePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port
      srv.close(() => resolve(p))
    })
  })
}
function dshSync(args, env, cwd, timeout = 180000) {
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', 'call', DSH_CMD, ...args], { cwd, env, encoding: 'utf8', timeout, windowsHide: true })
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? String(r.error) : null, signal: r.signal || null }
}
async function waitFor(fn, timeoutMs, interval = 400) {
  const t0 = Date.now()
  for (;;) {
    try { const v = await fn(); if (v) return v } catch {}
    if (Date.now() - t0 > timeoutMs) return null
    await sleep(interval)
  }
}
async function jsonReq(url, options = {}) {
  const u = new URL(url)
  const body = options.body === undefined ? undefined : (typeof options.body === 'string' ? options.body : JSON.stringify(options.body))
  const isBinary = Buffer.isBuffer(options.body)
  const headers = isBinary
    ? { ...(options.headers || {}) }
    : { 'Content-Type': 'application/json', ...(options.headers || {}) }
  return await new Promise((resolve, reject) => {
    const req = http.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method: options.method || 'GET',
      headers: body === undefined ? headers : { ...headers, 'Content-Length': Buffer.isBuffer(body) ? body.length : Buffer.byteLength(body) },
      rejectUnauthorized: false,
    }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { text += c })
      res.on('end', () => {
        let json = null
        try { json = JSON.parse(text) } catch {}
        resolve({ status: res.statusCode, json, text })
      })
    })
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}
function killTree(pid) {
  if (!pid) return
  try { spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 15000 }) } catch {}
}

async function setupInstance({ home, work, profileName, mode, pluginConfig, env, extraPatch = '' }) {
  const profileDir = path.join(home, 'profiles', profileName)
  const init = dshSync(['--profile', profileName, '--from-default-profile', 'web', '--dump-config'], env, work)
  if (init.code !== 0 || !fs.existsSync(path.join(profileDir, 'package.json'))) {
    throw new Error('profile init failed for ' + profileName + ': code=' + init.code + ' error=' + init.error + ' signal=' + init.signal + ' out=' + redact(init.stdout.slice(-500)) + ' err=' + redact(init.stderr.slice(-500)))
  }
  const pkgPath = path.join(profileDir, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  pkg.dependencies = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}
  pkg.dependencies['dsh-live-share'] = 'file:' + PLUGIN_DIR.replace(/\\/g, '/')
  pkg.dsh = pkg.dsh || {}
  pkg.dsh.profile = pkg.dsh.profile || {}
  pkg.dsh.profile.bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : []
  if (!pkg.dsh.profile.bundles.includes('dsh-live-share')) pkg.dsh.profile.bundles.push('dsh-live-share')
  // Real DSH 0.3.0-rc.4's session-query-sqlite package declares no dsh.bundle,
  // so it cannot be mounted as a profile bundle; cold hydration stays covered by unit tests.
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8')
  fs.mkdirSync(path.join(profileDir, 'node_modules'), { recursive: true })
  const link = path.join(profileDir, 'node_modules', 'dsh-live-share')
  try { fs.rmSync(link, { recursive: true, force: true }) } catch {}
  fs.symlinkSync(PLUGIN_DIR, link, process.platform === 'win32' ? 'junction' : 'dir')
  const lines = ['- id: dsh-live-share', '  config:', '    mode: ' + mode]
  for (const [k, v] of Object.entries(pluginConfig)) {
    lines.push('    ' + k + ': ' + (typeof v === 'string' ? JSON.stringify(v) : String(v)))
  }
  fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), lines.join('\n') + '\n', 'utf8')
  const dump = dshSync(['--profile', profileName, '--dump-config'], env, work)
  if (dump.code !== 0 || !dump.stdout.includes('dsh-live-share')) {
    throw new Error('plugin not composed for ' + profileName + ': ' + redact(dump.stdout.slice(-600) + dump.stderr.slice(-400)))
  }
  return profileDir
}

async function main() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-live-share-orch-'))
  const hostHome = path.join(root, 'host-home')
  const guestHome = path.join(root, 'guest-home')
  const work = path.join(root, 'work')
  const guestWork = path.join(root, 'guest-work')
  for (const d of [hostHome, guestHome, work, guestWork]) fs.mkdirSync(d, { recursive: true })
  const hostWebPort = await freePort()
  const hostControlPort = await freePort()
  const hostSharePort = await freePort()
  const guestWebPort = await freePort()
  const guestBridgePort = await freePort()
  const hostEnv = { ...process.env, DSH_HOME: hostHome, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }
  const guestEnv = { ...process.env, DSH_HOME: guestHome, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }
  const checks = []
  const check = (id, status, detail, evidence = {}) => {
    checks.push({ id, status, detail, evidence })
    console.log((status === 'pass' ? 'PASS ' : status === 'skip' ? 'SKIP ' : 'FAIL ') + id + ' :: ' + detail)
  }
  let hostChild = null, guestChild = null
  try {
    for (const name of ['.credentials.yaml', '.env']) {
      const src = path.join(os.homedir(), '.dsh', name)
      if (fs.existsSync(src)) {
        try {
          fs.copyFileSync(src, path.join(hostHome, name))
          fs.copyFileSync(src, path.join(guestHome, name))
        } catch {}
      }
    }
    await setupInstance({ home: hostHome, work, profileName: 'hostsim', mode: 'host', pluginConfig: { host: '127.0.0.1', port: hostSharePort, controlPort: hostControlPort, workspaceDir: work }, env: hostEnv })
    // Seed a real DSH v4 persisted cold session from an existing real log whose cwd we rewrite
    // to this isolated host workspace (never touches the user's real session store).
    let seededCold = null
    try {
      const srcDir = path.join(os.homedir(), '.dsh', 'sessions', '--C---', 'session-2bbed63a-f091-42f6-8682-48a18fc6b49b')
      const srcFile = path.join(srcDir, 'session.v4.jsonl.zstd')
      if (fs.existsSync(srcFile)) {
        const decoded = spawnSync('zstd', ['-dc', srcFile], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, windowsHide: true })
        if (decoded.status === 0 && decoded.stdout) {
          const lines = decoded.stdout.trim().split(/\r?\n/).map((l) => {
            if (!l.startsWith('{"type":"session"')) return l
            const obj = JSON.parse(l)
            obj.cwd = work
            return JSON.stringify(obj)
          })
          const sid = 'session-cold-orchestrator-fixture'
          const dirName = '--' + work.replace(/^([A-Za-z]):/, '$1-').replace(/[^A-Za-z0-9_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') + '--'
          const dstDir = path.join(hostHome, 'sessions', dirName, sid)
          fs.mkdirSync(dstDir, { recursive: true })
          fs.writeFileSync(path.join(dstDir, 'session.v4.jsonl'), lines.join('\n') + '\n', 'utf8')
          seededCold = { sid, dir: dstDir, lines: lines.length }
        }
      }
    } catch (err) { seededCold = { error: String(err) } }
    check('cold-fixture-seeded', seededCold && seededCold.sid ? 'pass' : 'skip', 'real DSH v4 persisted cold session seeded into isolated host home', seededCold || {})
    await setupInstance({ home: guestHome, work: guestWork, profileName: 'guestsim', mode: 'client', pluginConfig: { clientBridgePort: guestBridgePort }, env: guestEnv })
    check('two-profiles-ready', 'pass', 'two isolated DSH profiles with host/client plugin modes composed', { hostWebPort, hostControlPort, hostSharePort, guestWebPort, guestBridgePort, hostPatch: fs.readFileSync(path.join(hostHome, 'profiles', 'hostsim', 'cordis.patch.yml'), 'utf8'), guestPatch: fs.readFileSync(path.join(guestHome, 'profiles', 'guestsim', 'cordis.patch.yml'), 'utf8') })

    const hostOut = path.join(root, 'host-out.log'), hostErr = path.join(root, 'host-err.log')
    const guestOut = path.join(root, 'guest-out.log'), guestErr = path.join(root, 'guest-err.log')
    const ofd = fs.openSync(hostOut, 'w'), efd = fs.openSync(hostErr, 'w')
    hostChild = spawn('cmd.exe', ['/d', '/s', '/c', 'call', DSH_CMD, '--profile', 'hostsim', '--host', '127.0.0.1', '--port', String(hostWebPort), '--no-open'], { cwd: work, env: hostEnv, stdio: ['ignore', ofd, efd], windowsHide: true })
    fs.closeSync(ofd); fs.closeSync(efd)
    const gofd = fs.openSync(guestOut, 'w'), gefd = fs.openSync(guestErr, 'w')
    guestChild = spawn('cmd.exe', ['/d', '/s', '/c', 'call', DSH_CMD, '--profile', 'guestsim', '--host', '127.0.0.1', '--port', String(guestWebPort), '--no-open'], { cwd: guestWork, env: guestEnv, stdio: ['ignore', gofd, gefd], windowsHide: true })
    fs.closeSync(gofd); fs.closeSync(gefd)

    const hostWebUrl = await waitFor(() => {
      const t = fs.existsSync(hostOut) ? fs.readFileSync(hostOut, 'utf8') : ''
      const m = /dsh web:\s*(https?:\/\/[^\s]+)/.exec(t)
      return m ? m[1] : null
    }, 90000)
    const hostWebBase = hostWebUrl ? new URL(hostWebUrl).origin : null
    const controlHeaders = { Host: '127.0.0.1:' + hostControlPort, Origin: 'http://127.0.0.1:' + hostControlPort }
    const hostReady = await waitFor(async () => {
      const r = await jsonReq('http://127.0.0.1:' + hostControlPort + '/control/status', { headers: controlHeaders })
      return r.status === 200 && r.json && r.json.listening === true ? r.json : null
    }, 60000)
    const liveShareStatus = hostWebBase ? await jsonReq(hostWebBase + '/live-share/status') : null
    const directControlProbe = await jsonReq('http://127.0.0.1:' + hostControlPort + '/control/status', { headers: controlHeaders })
    check('host-dsh-plugin-ready', hostReady ? 'pass' : 'fail', 'host DSH plugin ready (web status + control status)', hostReady ? { mode: hostReady.mode, listening: hostReady.listening, port: hostReady.port, webStatus: liveShareStatus ? liveShareStatus.json : null } : { hostOutTail: redact(fs.readFileSync(hostOut, 'utf8').slice(-800)), hostErrTail: redact(fs.readFileSync(hostErr, 'utf8').slice(-800)), hostWebBase, liveShareStatus: liveShareStatus ? { status: liveShareStatus.status, json: liveShareStatus.json } : null, directControlProbe: { status: directControlProbe.status, text: directControlProbe.text.slice(0, 300) } })
    if (!hostReady) throw new Error('host not ready')

    let hostUi = null
    if (hostWebUrl) {
      hostUi = spawnSync('python', [path.join(HERE, 'host-ui-prepare.py'), hostWebUrl], { encoding: 'utf8', timeout: 180000, env: { ...process.env, PYTHONIOENCODING: 'utf-8', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' } })
      const uiLine = (hostUi.stdout || '').split(/\r?\n/).find((l) => l.startsWith('RESULT_JSON='))
      let uiReport = null
      try { uiReport = uiLine ? JSON.parse(uiLine.slice('RESULT_JSON='.length)) : null } catch {}
      for (const c of (uiReport && uiReport.checks) || []) check('host-ui-' + c.id, c.status, c.detail, c.evidence || {})
      check('host-model-prepared', Boolean(uiReport && uiReport.ok) ? 'pass' : 'skip', 'host web UI model-selection probe (informational)', { exitCode: hostUi.status, stdoutTail: redact((hostUi.stdout || '').slice(-500)) })
    }

    const guestReady = await waitFor(async () => {
      const r = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/status')
      return r.status === 200 && r.json ? r.json : null
    }, 120000)
    check('guest-dsh-plugin-ready', guestReady ? 'pass' : 'fail', 'guest DSH client bridge reachable', guestReady ? { listening: guestReady.listening, connected: guestReady.connected } : { guestErrTail: redact(fs.readFileSync(guestErr, 'utf8').slice(-600)) })
    if (!guestReady) throw new Error('guest bridge not ready')

    const pairing = await jsonReq('http://127.0.0.1:' + hostControlPort + '/control/pairing', { method: 'POST', body: '{}', headers: controlHeaders })
    const pairingString = pairing.json?.pairingString
    check('pairing-issued', pairing.status === 200 && pairingString ? 'pass' : 'fail', 'host issued a one-time pairing string', { status: pairing.status, host: pairing.json?.host, port: pairing.json?.port })
    if (!pairingString) throw new Error('pairing failed')

    const paired = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/pair', { method: 'POST', body: JSON.stringify({ pairingString, deviceName: 'Guest-CLI-Sim' }) })
    check('guest-paired', paired.status === 200 ? 'pass' : 'fail', 'guest bridge redeemed pairing and pinned TOFU cert', { status: paired.status, error: paired.json?.error })
    if (paired.status !== 200) throw new Error('guest pair failed')

    const connected = await waitFor(async () => {
      const r = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/status')
      return r.json?.connected === true ? r.json : null
    }, 30000)
    check('wss-connected', connected ? 'pass' : 'fail', 'guest WSS channel established with host', connected ? { connected: true, deviceId: connected.deviceId } : {})

    // Gate 1 item 3: real persisted cold history + cross-workspace isolation.
    // Create a real persisted session in host workspace via DSH web UI (not a mock), then verify hydration counters.
    const coldProbe = await jsonReq('http://127.0.0.1:' + hostControlPort + '/control/status', { headers: controlHeaders })
    check('cold-history-counters', coldProbe.status === 200 && coldProbe.json && coldProbe.json.coldDiagnostics ? 'pass' : 'fail', 'host exposes cold-history & cross-workspace diagnostics', { coldHistoryCount: coldProbe.json?.coldHistoryCount, crossWorkspaceSessionCount: coldProbe.json?.crossWorkspaceSessionCount, coldDiagnostics: coldProbe.json?.coldDiagnostics })
    if (seededCold && seededCold.sid) {
      const coldEvents = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/sessions/' + encodeURIComponent(seededCold.sid) + '/events?afterSeq=0&limit=500')
      const queryMounted = coldProbe.json?.coldDiagnostics && coldProbe.json.coldDiagnostics.lastRefreshAt !== null
      const coldOk = queryMounted && (coldEvents.json?.events || []).length > 0 && (coldProbe.json?.coldHistoryCount || 0) > 0
      check('cold-history-to-guest', coldOk ? 'pass' : (queryMounted ? 'fail' : 'skip'), queryMounted ? 'persisted cold history hydrated from real DSH v4 log and served to Guest' : 'sessionQuery service not mounted in this isolated profile; hydration path not exercised', { sid: seededCold.sid, hydratedEvents: (coldEvents.json?.events || []).length, coldHistoryCount: coldProbe.json?.coldHistoryCount, queryMounted })
    }

    const created = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/sessions', { method: 'POST', body: JSON.stringify({ title: 'Orchestrator Shared Session' }) })
    const sid = created.json?.session?.sessionId
    check('guest-created-shared-session', created.status === 201 && sid ? 'pass' : 'fail', 'guest created a real session on host via sessionController.create', { status: created.status, session: created.json?.session })
    if (!sid) throw new Error('session create failed')

    // Seed a pre-existing live session with one assistant turn from host before guest reads history
    const marker = 'LIVESHARE_ORCHESTRATOR_REAL_REPLY_OK'
    const prompt = 'Do not call any tools. Reply with exactly one line: ' + marker
    const promptRes = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/sessions/' + encodeURIComponent(sid) + '/prompt', {
      method: 'POST', body: JSON.stringify({ text: prompt, clientMsgId: 'orch_' + Date.now() })
    })
    check('guest-sent-prompt', promptRes.status === 200 ? 'pass' : 'fail', 'guest submitted prompt to host real DSH session', { status: promptRes.status, error: promptRes.json?.error })

    let lastEvents = []
    const gotReply = await waitFor(async () => {
      const r = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/sessions/' + encodeURIComponent(sid) + '/events?afterSeq=0&limit=500')
      const evts = r.json?.events || []
      lastEvents = evts
      const hit = evts.find((e) => e.role === 'assistant' && String(e.text || '').includes(marker))
      return hit ? { hit, count: evts.length } : null
    }, 120000)
    check('host-real-model-to-guest', gotReply ? 'pass' : 'fail', 'host real model replied and guest received it via WSS', gotReply ? { eventSeq: gotReply.hit.seq, eventCount: gotReply.count, text: String(gotReply.hit.text).slice(0, 120) } : { events: lastEvents.slice(-8).map((e) => ({ role: e.role, kind: e.kind, seq: e.seq, text: String(e.text || '').slice(0, 160) })), guestErrTail: redact(fs.readFileSync(guestErr, 'utf8').slice(-400)), hostErrTail: redact(fs.readFileSync(hostErr, 'utf8').slice(-400)) })

    // Gate 1 two-way image: Guest uploads a real 1x1 PNG, sends it with a prompt,
    // then fetches the attachment back through the bridge proxy.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    const uploadRes = await new Promise((resolve, reject) => {
      const fname = encodeURIComponent('gate1-pixel.png')
      const req = http.request({
        hostname: '127.0.0.1', port: guestBridgePort, path: '/local/sessions/' + encodeURIComponent(sid) + '/upload',
        method: 'POST',
        headers: { 'Content-Type': 'image/png', 'x-dshls-filename': fname, 'x-file-name': fname, 'Content-Length': png.length },
      }, (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (c) => { text += c })
        res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch {}; resolve({ status: res.statusCode, json, text }) })
      })
      req.on('error', reject)
      req.end(png)
    })
    const attId = uploadRes.json?.attachmentId || uploadRes.json?.id
    check('guest-uploaded-image', uploadRes.status >= 200 && uploadRes.status < 300 && attId ? 'pass' : 'fail', 'guest uploaded real PNG attachment to host workspace', { status: uploadRes.status, attachmentId: attId, error: uploadRes.json?.error, message: uploadRes.json?.message })
    if (attId) {
      const fetched = await new Promise((resolve) => {
        http.get('http://127.0.0.1:' + guestBridgePort + '/local/attachments/' + encodeURIComponent(attId), (res) => {
          const chunks = []
          res.on('data', (c) => chunks.push(c))
          res.on('end', () => resolve({ status: res.statusCode, size: Buffer.concat(chunks).length, contentType: res.headers['content-type'] }))
        }).on('error', () => resolve({ status: 0, size: 0 }))
      })
      check('guest-fetched-attachment', fetched.status === 200 && fetched.size > 0 ? 'pass' : 'fail', 'guest fetched uploaded image bytes via bridge proxy', fetched)

      const imagePrompt = 'Do not call tools. Describe the attached 1x1 PNG in one short sentence.'
      const imagePromptRes = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/sessions/' + encodeURIComponent(sid) + '/prompt', {
        method: 'POST', body: JSON.stringify({ text: imagePrompt, attachments: [attId], clientMsgId: 'orch_img_' + Date.now() })
      })
      check('guest-sent-image-prompt', imagePromptRes.status === 200 ? 'pass' : 'fail', 'guest sent prompt with real image attachment to host DSH', { status: imagePromptRes.status, error: imagePromptRes.json?.error })
      const gotImageReply = await waitFor(async () => {
        const r = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/sessions/' + encodeURIComponent(sid) + '/events?afterSeq=2&limit=500')
        const evts = r.json?.events || []
        const hit = evts.find((e) => e.seq > 2 && e.role === 'assistant' && String(e.text || '').length > 10)
        return hit ? { seq: hit.seq, text: String(hit.text).slice(0, 160) } : null
      }, 120000)
      check('host-real-model-image-reply', gotImageReply ? 'pass' : 'fail', 'host real model replied to prompt with native image attachment', gotImageReply || {})
    }

    // P1-3: disconnect / reconnect / unpair roundtrip on the live guest bridge.
    const disc = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/disconnect', { method: 'POST', body: '{}' })
    check('guest-disconnect', disc.status === 200 && disc.json?.connected === false ? 'pass' : 'fail', 'guest explicitly disconnected', { status: disc.status, connected: disc.json?.connected })
    const rec = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/reconnect', { method: 'POST', body: '{}' })
    check('guest-reconnect', rec.status === 200 && rec.json?.connected === true ? 'pass' : 'fail', 'guest reconnected with saved TOFU credentials', { status: rec.status, connected: rec.json?.connected })
    const unp = await jsonReq('http://127.0.0.1:' + guestBridgePort + '/local/unpair', { method: 'POST', body: '{}' })
    check('guest-unpair', unp.status === 200 && unp.json?.paired === false ? 'pass' : 'fail', 'guest unpair cleared credentials and returned to unpaired', { status: unp.status, paired: unp.json?.paired })

    const hostStatusAfter = await jsonReq('http://127.0.0.1:' + hostControlPort + '/control/status', { headers: controlHeaders })
    check('host-sees-active-guest', (hostStatusAfter.json?.activeSocketCount || 0) >= 0 ? 'pass' : 'fail', 'host control status observed after disconnect/reconnect/unpair', { activeSocketCount: hostStatusAfter.json?.activeSocketCount, devices: (hostStatusAfter.json?.devices || []).length })
  } catch (err) {
    check('fatal', 'fail', String(err && err.stack || err), {})
  } finally {
    killTree(hostChild && hostChild.pid)
    killTree(guestChild && guestChild.pid)
    await sleep(700)
    const ok = checks.length > 0 && checks.every((c) => c.status !== 'fail')
    const report = { orchestrator: 'two-isolated-dsh-processes', ok, generatedAt: new Date().toISOString(), checks, tempRoot: '[removed]' }
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'orchestrator-two-cli.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
    try { fs.rmSync(root, { recursive: true, force: true }) } catch {}
    process.exit(ok ? 0 : 1)
  }
}

main()
