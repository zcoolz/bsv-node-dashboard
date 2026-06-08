// Mutating actions on the bitcoind process. Auth-gated.
// Each action returns { ok: boolean, message?: string }.

import { execSync, spawn } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync, mkdirSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME = process.env.DASHBOARD_HOME || join(homedir(), '.bsv-node-dashboard')
const PATH_CACHE = join(HOME, 'bitcoind-path')

// Common bitcoind install paths to try when there's no live process to inspect.
const FALLBACK_PATHS = [
  `${homedir()}/bin/bitcoind`,
  '/usr/local/bin/bitcoind',
  '/usr/bin/bitcoind',
  '/opt/bitcoin/bin/bitcoind'
]

export class ActionHandler {
  constructor (rpc, datadir) {
    this.rpc = rpc
    this.datadir = datadir
    mkdirSync(HOME, { recursive: true })
    this._bitcoindPath = this.loadCachedPath()
  }

  loadCachedPath () {
    if (!existsSync(PATH_CACHE)) return null
    try { return readFileSync(PATH_CACHE, 'utf8').trim() || null } catch { return null }
  }

  // Called by the collector each tick whenever we have a live PID — keeps the cache fresh
  // so we can start bitcoind back up even after it exits.
  observePath (pid) {
    if (!pid || this._bitcoindPath) return
    try {
      const real = readlinkSync(`/proc/${pid}/exe`)
      if (real && real !== this._bitcoindPath) {
        this._bitcoindPath = real
        writeFileSync(PATH_CACHE, real + '\n')
      }
    } catch {}
  }

  detectBitcoindPath () {
    if (this._bitcoindPath) return this._bitcoindPath
    // Try inspecting any live bitcoind process
    try {
      const out = execSync("ps -eo args 2>/dev/null", { encoding: 'utf8' })
      const m = out.match(/(\S*bitcoind)\s+(?:[^\n]*\s)?-datadir=/)
      if (m) {
        this._bitcoindPath = m[1]
        try { writeFileSync(PATH_CACHE, m[1] + '\n') } catch {}
        return this._bitcoindPath
      }
    } catch {}
    // Fallback to common install locations
    for (const p of FALLBACK_PATHS) {
      if (existsSync(p)) {
        this._bitcoindPath = p
        try { writeFileSync(PATH_CACHE, p + '\n') } catch {}
        return p
      }
    }
    return null
  }

  // Stop bitcoind cleanly via RPC. Returns after the stop is acknowledged —
  // the actual shutdown may take 30-90s as it flushes UTXO cache.
  async stop () {
    try {
      await this.rpc.call('stop')
      return { ok: true, message: 'Stop command issued. bitcoind is flushing UTXO cache and will exit in ~30-90s.' }
    } catch (err) {
      return { ok: false, message: `RPC stop failed: ${err.message}` }
    }
  }

  // Launch bitcoind with -daemon. Won't double-start.
  async start () {
    // First check it isn't already running.
    try {
      const isRunning = execSync(`pgrep -f '/bitcoind[[:space:]].*-datadir=' 2>/dev/null || true`, { encoding: 'utf8' }).trim()
      if (isRunning) {
        return { ok: false, message: 'bitcoind is already running.' }
      }
    } catch {}

    const bin = this.detectBitcoindPath()
    if (!bin) return { ok: false, message: 'Could not auto-detect bitcoind binary path. Last-running command line had no -datadir.' }

    try {
      const child = spawn(bin, [`-datadir=${this.datadir}`, '-daemon'], {
        detached: true, stdio: 'ignore'
      })
      child.unref()
      return { ok: true, message: `Started ${bin} with -datadir=${this.datadir} -daemon` }
    } catch (err) {
      return { ok: false, message: `Spawn failed: ${err.message}` }
    }
  }

  // Disconnect a peer by address (RPC: disconnectnode).
  async disconnectPeer (addr) {
    if (!addr) return { ok: false, message: 'Address required.' }
    try {
      await this.rpc.call('disconnectnode', [addr])
      return { ok: true, message: `Disconnected ${addr}` }
    } catch (err) {
      return { ok: false, message: `RPC disconnectnode failed: ${err.message}` }
    }
  }
}
