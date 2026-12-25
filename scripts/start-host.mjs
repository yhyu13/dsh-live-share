#!/usr/bin/env node
/**
 * Standalone Host CLI runner for two-PC testing of dsh-live-share.
 *
 * Usage:
 *   node scripts/start-host.mjs --host 192.168.1.80 --workspace <dir> [--port 8930] [--control-port 8931] [--name "My Workspace"] [--seed-demo]
 */
import path from 'node:path'
import { LiveShareHostService, InMemoryWorkspaceRuntime } from '../src/host-service.js'
import { listCandidateInterfaces, validateBindHost } from '../src/security.js'

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--seed-demo') {
      args.seedDemo = true
    } else if (a.startsWith('--') && i + 1 < argv.length) {
      args[a.slice(2)] = argv[++i]
    }
  }
  return args
}

function pickDefaultHostIp() {
  const candidates = listCandidateInterfaces()
  const preferred = candidates.find((c) => c.kind === 'tailscale')
    || candidates.find((c) => c.kind === 'lan')
    || candidates.find((c) => c.kind === 'loopback')
  return preferred ? preferred.address : '127.0.0.1'
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const workspaceDir = path.resolve(args.workspace || process.cwd())
  const workspaceName = args.name || path.basename(workspaceDir)
  const hostIp = validateBindHost(args.host || pickDefaultHostIp())
  const port = Number(args.port ?? 8930)
  const controlPort = args['control-port'] === 'none' ? null : Number(args['control-port'] ?? 8931)

  const runtime = new InMemoryWorkspaceRuntime({
    workspaceId: args['workspace-id'] || `ws_${path.basename(workspaceDir)}`,
    workspaceName,
    workspaceDir,
  })

  if (args.seedDemo) {
    runtime.createSession({
      title: '历史工作会话（Host 预置）',
      initialEvents: [
        { role: 'user', kind: 'user_message', provenance: 'Host', text: '欢迎加入当前共享工作区。' },
        { role: 'assistant', kind: 'assistant_message', provenance: 'Host', text: '所有历史与新建会话已实时同步。' },
      ],
    })
  }

  const hostService = new LiveShareHostService({
    host: hostIp,
    port,
    controlHost: '127.0.0.1',
    controlPort,
    workspaceId: runtime.workspaceId,
    workspaceName,
    workspaceDir,
    runtime,
  })

  const status = await hostService.start()
  const pairing = hostService.createPairing({ ttlMs: 120_000 })

  console.log('============================================================')
  console.log(' dsh-live-share Host Service STARTED')
  console.log('============================================================')
  console.log(` Workspace       : ${status.workspaceName} (${workspaceDir})`)
  console.log(` Host HTTPS/WSS  : https://${status.host}:${status.port}`)
  console.log(` TLS Fingerprint : ${status.fingerprintSha256}`)
  if (status.controlUrl) {
    console.log(` Host Control UI : ${status.controlUrl}`)
  }
  console.log('------------------------------------------------------------')
  console.log(' One-Time Pairing String (valid 120s, single-use):')
  console.log(` ${pairing.pairingString}`)
  console.log('------------------------------------------------------------')
  console.log(' Candidate Interfaces:')
  for (const nic of listCandidateInterfaces()) {
    console.log(`   - [${nic.kind}] ${nic.address} (${nic.name})`)
  }
  console.log('============================================================')

  const shutdown = async () => {
    console.log('\n[dsh-live-share] Shutting down Host service...')
    await hostService.stop()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((err) => {
  console.error(`[dsh-live-share Host Error] ${err.message}`)
  process.exit(1)
})
