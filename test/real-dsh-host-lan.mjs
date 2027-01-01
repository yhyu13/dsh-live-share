#!/usr/bin/env node
// Long-lived real DSH host for physical two-PC AC-05/AC-06 real-model retest.
// Reuses the demo workspace cert + pairing store so the paired Guest reconnects seamlessly.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = path.resolve(HERE, '..')
const DSH_CMD = process.env.DSH_E2E_CMD || 'C:/Users/yuhang/AppData/Local/Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd'
const HOST_IP = process.env.DSHLS_HOST_IP || '192.168.1.80'
const SHARE_PORT = Number(process.env.DSHLS_PORT || 8930)
const CONTROL_PORT = Number(process.env.DSHLS_CONTROL_PORT || 8931)
const WORKSPACE_ID = 'ws_dsh-live-share'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function freePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)) })
  })
}
function dshSync(args, env, cwd, timeout = 180000) {
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', 'call', DSH_CMD, ...args], { cwd, env, encoding: 'utf8', timeout, windowsHide: true })
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? String(r.error) : null }
}
function killTree(pid) {
  if (!pid) return
  try { spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 15000 }) } catch {}
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-live-share-realhost-'))
  const home = path.join(root, 'home')
  const work = path.join(root, 'work')
  fs.mkdirSync(work, { recursive: true })
  const env = { ...process.env, DSH_HOME: home, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }
  for (const name of ['.credentials.yaml', '.env']) {
    const src = path.join(os.homedir(), '.dsh', name)
    if (fs.existsSync(src)) { try { fs.copyFileSync(src, path.join(home, name)) } catch {} }
  }
  // Reuse the demo workspace cert + pairing store so the pinned Guest reconnects.
  const demoState = path.join(os.homedir(), '.dsh', 'live-share', WORKSPACE_ID)
  const dstState = path.join(home, 'live-share', WORKSPACE_ID)
  fs.mkdirSync(dstState, { recursive: true })
  for (const f of ['tls-cert.json', 'pairing-store.json']) {
    const src = path.join(demoState, f)
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dstState, f))
  }
  // Compose profile with plugin in host mode.
  const profileDir = path.join(home, 'profiles', 'realhostlan')
  const init = dshSync(['--profile', 'realhostlan', '--from-default-profile', 'web', '--dump-config'], env, work)
  if (init.code !== 0 || !fs.existsSync(path.join(profileDir, 'package.json'))) {
    throw new Error('profile init failed: ' + (init.error || init.stderr.slice(-400)))
  }
  const pkgPath = path.join(profileDir, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  pkg.dependencies = pkg.dependencies || {}
  pkg.dependencies['dsh-live-share'] = 'file:' + PLUGIN_DIR.replace(/\\/g, '/')
  pkg.dsh = pkg.dsh || {}; pkg.dsh.profile = pkg.dsh.profile || {}
  pkg.dsh.profile.bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : []
  if (!pkg.dsh.profile.bundles.includes('dsh-live-share')) pkg.dsh.profile.bundles.push('dsh-live-share')
  fs.mkdirSync(path.join(profileDir, 'node_modules'), { recursive: true })
  // Reuse the already-installed WorkBuddy bridge from the desktop profile (workbuddy provider needs it).
  const desktopBridge = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-workbuddy-bridge')
  let bridgeLinked = false
  if (fs.existsSync(path.join(desktopBridge, 'package.json'))) {
    const dstBridge = path.join(profileDir, 'node_modules', 'dsh-workbuddy-bridge')
    try { fs.rmSync(dstBridge, { recursive: true, force: true }) } catch {}
    try { fs.symlinkSync(desktopBridge, dstBridge, process.platform === 'win32' ? 'junction' : 'dir'); bridgeLinked = true } catch {}
    if (bridgeLinked && !pkg.dsh.profile.bundles.includes('dsh-workbuddy-bridge')) pkg.dsh.profile.bundles.push('dsh-workbuddy-bridge')
  }
  console.log('WORKBUDDY_BRIDGE_LINKED=' + bridgeLinked)
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8')
  fs.mkdirSync(path.join(profileDir, 'node_modules'), { recursive: true })
  const link = path.join(profileDir, 'node_modules', 'dsh-live-share')
  try { fs.rmSync(link, { recursive: true, force: true }) } catch {}
  fs.symlinkSync(PLUGIN_DIR, link, process.platform === 'win32' ? 'junction' : 'dir')
  const patch = [
    '- id: dsh-live-share',
    '  config:',
    '    mode: host',
    '    host: ' + JSON.stringify(HOST_IP),
    '    port: ' + SHARE_PORT,
    '    controlPort: ' + CONTROL_PORT,
    '    workspaceId: ' + JSON.stringify(WORKSPACE_ID),
    '    workspaceName: DSH-LiveShare-Demo',
    '    workspaceDir: ' + JSON.stringify(work),
    '- id: agent-default-model',
    '  name: "@deepseek-ai/dsh-agent-default-model"',
    '  config:',
    '    provider: workbuddy',
    '    model: ' + JSON.stringify(process.env.DSHLS_MODEL || 'deepseek-v4.1-flash-paid'),
    '- id: llm-workbuddy',
    '  name: dsh-workbuddy-bridge',
  ].join('\n') + '\n'
  fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), patch, 'utf8')
  const dump = dshSync(['--profile', 'realhostlan', '--dump-config'], env, work)
  if (dump.code !== 0 || !dump.stdout.includes('dsh-live-share')) throw new Error('compose failed')

  const webPort = await freePort()
  const out = path.join(root, 'out.log'), err = path.join(root, 'err.log')
  const ofd = fs.openSync(out, 'w'), efd = fs.openSync(err, 'w')
  const child = spawn('cmd.exe', ['/d', '/s', '/c', 'call', DSH_CMD, '--profile', 'realhostlan', '--host', '127.0.0.1', '--port', String(webPort), '--no-open'], { cwd: work, env, stdio: ['ignore', ofd, efd], windowsHide: true })
  fs.closeSync(ofd); fs.closeSync(efd)
  process.on('SIGINT', () => { killTree(child.pid); process.exit(0) })
  process.on('SIGTERM', () => { killTree(child.pid); process.exit(0) })

  // Wait for plugin control status.
  const t0 = Date.now()
  let ok = false
  while (Date.now() - t0 < 180000) {
    try {
      const r = await fetch('http://127.0.0.1:' + CONTROL_PORT + '/control/status')
      const j = await r.json().catch(() => null)
      if (r.status === 200 && j && j.listening === true) {
        console.log('REALHOST_READY ' + JSON.stringify({ workspaceId: j.workspaceId, port: j.port, fingerprint: j.fingerprintSha256, sessionCount: j.sessionCount }))
        ok = true
        break
      }
    } catch {}
    await sleep(1500)
  }
  if (!ok) {
    console.log('REALHOST_FAILED')
    try { console.log(fs.readFileSync(err, 'utf8').slice(-800)) } catch {}
    killTree(child.pid)
    process.exit(1)
  }
  console.log('REALHOST_UP web=' + webPort + ' share=' + HOST_IP + ':' + SHARE_PORT + ' home=' + root)
  // Keep alive until killed.
  const heartbeat = setInterval(() => { console.log('REALHOST_HEARTBEAT ' + new Date().toISOString(), { flush: true }) }, 300000)
  heartbeat.unref?.()
  await new Promise(() => {})
}

main().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1) })