#!/usr/bin/env node
/**
 * Standalone Guest CLI runner for two-PC testing of dsh-live-share.
 *
 * Usage:
 *   node scripts/start-guest.mjs --pair dshls://v1/... [--port 8932] [--device-name "Guest-Laptop"] [--state ./guest-state.json]
 */
import os from 'node:os'
import path from 'node:path'
import { LiveShareClientBridge } from '../src/client-bridge.js'

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--') && i + 1 < argv.length) {
      args[a.slice(2)] = argv[++i]
    }
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const listenPort = Number(args.port ?? 8932)
  const deviceName = args['device-name'] || 'Guest-PC'
  const defaultStatePath = path.join(
    process.env.DSH_HOME || path.join(os.homedir(), '.dsh'),
    'live-share',
    'guest-state.json',
  )
  const statePath = path.resolve(args.state || defaultStatePath)

  const bridge = new LiveShareClientBridge({
    listenPort,
    statePath,
    autoReconnect: true,
  })

  await bridge.start({ autoConnect: !args.pair })

  if (args.pair) {
    await bridge.pair(args.pair, { deviceName })
  }

  const status = bridge.getStatus()
  console.log('============================================================')
  console.log(' dsh-live-share Guest Client Bridge STARTED (127.0.0.1 only)')
  console.log('============================================================')
  console.log(` Guest Dialog UI : ${status.url}`)
  console.log(` State File      : ${statePath}`)
  console.log(` Connected       : ${status.connected}`)
  if (status.paired) {
    console.log(` Host Endpoint   : https://${status.host}:${status.hostPort}`)
    console.log(` Workspace       : ${status.workspaceName} (${status.sessionCount} sessions synced)`)
    console.log(` Device ID       : ${status.deviceId} (${status.deviceName})`)
  } else {
    console.log(' Status          : Waiting for pairing string in Guest Dialog UI')
  }
  console.log('============================================================')

  const shutdown = async () => {
    console.log('\n[dsh-live-share] Shutting down Guest Client Bridge...')
    await bridge.stop()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((err) => {
  console.error(`[dsh-live-share Guest Error] ${err.code || 'ERROR'}: ${err.message}`)
  process.exit(1)
})
