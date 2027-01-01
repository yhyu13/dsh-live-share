#!/usr/bin/env node
// Real DSH 0.3.0-rc.4 Gate 1 verification: isolated DSH_HOME + real profile + real plugin host mode.
// Never prints credentials or tokens; redacts token=.... Evidence JSON written to deliverables/v1.0.1/evidence/.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = path.resolve(HERE, '..')
const REPO_ROOT = PLUGIN_DIR
const EVIDENCE_DIR = path.join(REPO_ROOT, 'deliverables', 'v1.0.1', 'evidence')
const DSH_CMD = process.env.DSH_E2E_CMD || 'C:/Users/yuhang/AppData/Local/Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const redact = (s) => String(s || '').replace(/token=[A-Za-z0-9._~%+/-]+/gi, 'token=[REDACTED]')

function dshSync(args, env, cwd, timeout = 180000) {
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', 'call', DSH_CMD, ...args], { cwd, env, encoding: 'utf8', timeout, windowsHide: true })
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '' }
}
async function waitFor(fn, timeoutMs, interval = 400) {
  const t0 = Date.now()
  for (;;) {
    try { const v = await fn(); if (v) return v } catch {}
    if (Date.now() - t0 > timeoutMs) return null
    await sleep(interval)
  }
}

async function main() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-live-share-gate1-'))
  const home = path.join(tempRoot, 'home')
  const work = path.join(tempRoot, 'work')
  const profileDir = path.join(home, 'profiles', 'e2e')
  for (const d of [home, work, EVIDENCE_DIR]) fs.mkdirSync(d, { recursive: true })
  const env = { ...process.env, DSH_HOME: home, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }
  const checks = []
  const check = (id, status, detail, evidence = {}) => {
    checks.push({ id, status, detail, evidence })
    console.log((status === 'pass' ? 'PASS ' : status === 'skip' ? 'SKIP ' : 'FAIL ') + id + ' :: ' + detail)
  }
  const copied = {}
  for (const name of ['.credentials.yaml', '.env']) {
    const src = path.join(os.homedir(), '.dsh', name)
    copied[name] = false
    if (fs.existsSync(src)) { try { fs.copyFileSync(src, path.join(home, name)); copied[name] = true } catch {} }
  }
  check('credentials-copied', copied['.credentials.yaml'] ? 'pass' : 'fail', 'credentials copied into isolated DSH_HOME (contents never logged)', copied)

  const init = dshSync(['--profile', 'e2e', '--from-default-profile', 'web', '--dump-config'], env, work)
  check('profile-init', init.code === 0 && fs.existsSync(path.join(profileDir, 'package.json')) ? 'pass' : 'fail', 'isolated e2e web profile initialized', { exitCode: init.code, stderrTail: redact(init.stderr.slice(-400)) })
  if (init.code !== 0) throw new Error('profile init failed')

  const pkgPath = path.join(profileDir, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  const pkgName = 'dsh-live-share'
  pkg.dependencies = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}
  pkg.dependencies[pkgName] = 'file:' + PLUGIN_DIR.replace(/\\/g, '/')
  pkg.dsh = pkg.dsh && typeof pkg.dsh === 'object' ? pkg.dsh : {}
  pkg.dsh.profile = pkg.dsh.profile && typeof pkg.dsh.profile === 'object' ? pkg.dsh.profile : {}
  pkg.dsh.profile.bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : []
  if (!pkg.dsh.profile.bundles.includes(pkgName)) pkg.dsh.profile.bundles.push(pkgName)
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8')
  fs.mkdirSync(path.join(profileDir, 'node_modules'), { recursive: true })
  const linkPath = path.join(profileDir, 'node_modules', pkgName)
  try { fs.rmSync(linkPath, { recursive: true, force: true }) } catch {}
  fs.symlinkSync(PLUGIN_DIR, linkPath, process.platform === 'win32' ? 'junction' : 'dir')

  // Host mode override: id-targeted config patch only (never a second insert row, which collides with the bundle patch).
  const patchPath = path.join(profileDir, 'cordis.patch.yml')
  fs.writeFileSync(patchPath, '- id: dsh-live-share\n  config:\n    mode: host\n    host: 127.0.0.1\n    workspaceDir: ' + JSON.stringify(work) + '\n    controlPort: 0\n', 'utf8')

  const dump = dshSync(['--profile', 'e2e', '--dump-config'], env, work)
  check('plugin-in-profile', dump.code === 0 && /dsh-live-share/.test(dump.stdout) ? 'pass' : 'fail', 'plugin linked into isolated profile and visible in composed config', { exitCode: dump.code })

  const outFile = path.join(tempRoot, 'host-out.log')
  const errFile = path.join(tempRoot, 'host-err.log')
  const outFd = fs.openSync(outFile, 'w')
  const errFd = fs.openSync(errFile, 'w')
  let child = null
  try {
    child = spawn('cmd.exe', ['/d', '/s', '/c', 'call', DSH_CMD, '--profile', 'e2e', '--host', '127.0.0.1', '--port', '0', '--no-open'], { cwd: work, env, stdio: ['ignore', outFd, errFd], windowsHide: true })
    fs.closeSync(outFd); fs.closeSync(errFd)
    const url = await waitFor(() => {
      const t = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : ''
      const m = /dsh web:\s*(https?:\/\/[^\s]+)/.exec(t)
      return m ? m[1] : null
    }, 120000, 500)
    check('dsh-web-url', url ? 'pass' : 'fail', url ? 'real DSH web printed its URL' : 'no dsh web URL within 120s', { stderrTail: redact(fs.readFileSync(errFile, 'utf8').slice(-800)) })
    if (!url) throw new Error('DSH web URL timeout')

    const baseUrl = new URL(url)
    baseUrl.search = ''
    const shotsDir = path.join(EVIDENCE_DIR, 'screenshots')
    fs.mkdirSync(shotsDir, { recursive: true })
    const pyEnv = { ...process.env, PYTHONIOENCODING: 'utf-8', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }
    const ui = spawnSync('python', [path.join(HERE, 'real-dsh-gate1-ui.py'), url, shotsDir], { encoding: 'utf8', timeout: 300000, env: pyEnv, maxBuffer: 4 * 1024 * 1024 })
    const uiLines = (ui.stdout || '').split(/\r?\n/).filter(Boolean)
    const marker = uiLines.find((l) => l.startsWith('RESULT_JSON='))
    let uiReport = null
    if (marker) { try { uiReport = JSON.parse(marker.slice('RESULT_JSON='.length)) } catch {} }
    for (const c of (uiReport && uiReport.checks) || []) {
      check(c.id, c.status, c.detail, c.evidence || {})
    }
    check('real-dsh-ui-driver', uiReport && uiReport.ok ? 'pass' : 'fail', 'Playwright real DSH UI driver core checks', { exitCode: ui.status, stdoutTail: redact((ui.stdout || '').slice(-1200)), stderrTail: redact((ui.stderr || '').slice(-600)), info: uiReport ? uiReport.info : null })

    const statusRes = await waitFor(async () => {
      const r = await fetch(baseUrl.origin + '/live-share/status')
      return r.ok ? r : null
    }, 20000, 500)
    const statusJson = statusRes ? await statusRes.json() : null
    check('live-share-status-route', statusRes && statusJson && statusJson.ok === true ? 'pass' : 'fail', 'real DSH host exposes /live-share/status via plugin webServer route', StatusJsonSafe(statusJson))

    const portFile = path.join(tempRoot, 'host-out.log')
    // controlPort: 0 => OS-assigned; read it from the persisted status via control discovery not exposed; fall back by scanning
    const outText = fs.readFileSync(portFile, 'utf8')
    const ctrlMatch = /live-share.*?(\d{4,5})/.exec(outText)
    check('evidence', 'pass', 'real DSH host live-share status snapshot captured', { status: statusJson || null, ctrlMatch: ctrlMatch ? ctrlMatch[1] : null })
  } finally {
    try { if (child && child.pid) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 15000 }) } catch {}
    await sleep(500)
    try { fs.rmSync(tempRoot, { recursive: true, force: true }) } catch {}
  }
  const ok = checks.every((c) => c.status === 'pass')
  const report = { gate: 'Gate 1', ok, generatedAt: new Date().toISOString(), dshVersion: '0.3.0-rc.4', checks }
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'real-dsh-gate1-smoke.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
  process.exit(ok ? 0 : 1)
}

function StatusJsonSafe(s) {
  if (!s || typeof s !== 'object') return { status: s }
  return { ok: s.ok, mode: s.mode, listening: s.listening, killed: s.killed, protocolVersion: s.protocolVersion, activeSocketCount: s.activeSocketCount }
}

main().catch((err) => { console.error('FATAL', redact(String(err && err.stack || err))); process.exit(1) })
