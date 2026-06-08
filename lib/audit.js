// Operator audit — detects common config mistakes that hurt node performance.
// Returns a list of findings: [{ level, code, title, detail, fix }].

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export function runAudit ({ datadir, conf, snapshot }) {
  const findings = []

  // 1. Datadir on /mnt/c (the 9p mount trap on Windows/WSL2)
  if (datadir && datadir.startsWith('/mnt/c/')) {
    findings.push({
      level: 'critical',
      code: 'datadir_9p',
      title: 'Datadir is on /mnt/c — this is the 9p translation layer',
      detail: 'On Windows/WSL2, /mnt/c routes every disk read/write through a slow translation layer. Block validation gets capped at single-digit MB/s even on NVMe. This is the single biggest cause of slow IBD on Windows.',
      fix: 'Migrate datadir to a VHDX mounted as native ext4 inside WSL2. See the BSV_NODE_VHDX_HANDBOOK.md or run `wsl --mount --vhd` after creating an expandable VHDX with diskpart.'
    })
  }

  // 2. Missing rpcworkqueue
  if (conf && !conf.raw?.includes('rpcworkqueue')) {
    findings.push({
      level: 'warn',
      code: 'rpcworkqueue_default',
      title: 'rpcworkqueue not set — default is only 16',
      detail: 'Any RPC client (this dashboard, scripts, monitoring) firing concurrent requests can exhaust the default queue and cause "request rejected" warnings.',
      fix: 'Add `rpcworkqueue=128` and `rpcthreads=16` to your bitcoin.conf, then restart bitcoind.'
    })
  }

  // 3. Low dbcache for the host RAM
  if (conf?.raw && snapshot?.system?.memory?.totalMb) {
    const m = conf.raw.match(/^dbcache\s*=\s*(\d+)/m)
    const dbcache = m ? parseInt(m[1], 10) : 450  // default
    const totalMb = snapshot.system.memory.totalMb
    const recommended = Math.min(16000, Math.floor(totalMb * 0.5))
    if (dbcache < recommended * 0.5) {
      findings.push({
        level: 'info',
        code: 'dbcache_low',
        title: `dbcache is only ${dbcache} MB — your hardware can do more`,
        detail: `You have ${(totalMb/1024).toFixed(0)} GB RAM available. A larger dbcache means more UTXO entries cached in RAM, which translates directly to faster validation during IBD.`,
        fix: `Add or update \`dbcache=${recommended}\` in bitcoin.conf (uses ~${recommended} MB RAM).`
      })
    }
  }

  // 4. No prune set on a small disk
  if (conf?.raw && snapshot?.disk?.totalBytes) {
    const totalGb = snapshot.disk.totalBytes / 1024 / 1024 / 1024
    const hasPrune = /^prune\s*=\s*\d+/m.test(conf.raw)
    if (!hasPrune && totalGb < 2000) {
      findings.push({
        level: 'warn',
        code: 'no_prune',
        title: 'No pruning set on a sub-2TB disk',
        detail: `Your datadir disk is ${totalGb.toFixed(0)} GB. BSV's full chain is large and growing — without pruning, you'll run out of space.`,
        fix: 'Add `prune=50000` (50 GB target) to bitcoin.conf for a pruned node, or move to a larger drive.'
      })
    }
  }

  // 5. Bitcoind not running as systemd / no auto-restart guard
  if (snapshot?.bitcoindState === 'running' && snapshot.bitcoind?.etime) {
    // Heuristic: if uptime < 1 hour AND log shows recent unclean shutdowns, suggest systemd
    // (We can't easily tell here — just provide an info hint.)
    // Skip for now to avoid noise.
  }

  // 6. dbcache + mempool exceeds available RAM
  if (conf?.raw && snapshot?.system?.memory?.totalMb) {
    const dbm = conf.raw.match(/^dbcache\s*=\s*(\d+)/m)
    const mpm = conf.raw.match(/^maxmempool\s*=\s*(\d+)/m)
    const dbcache = dbm ? parseInt(dbm[1], 10) : 450
    const mempool = mpm ? parseInt(mpm[1], 10) : 300
    const totalMb = snapshot.system.memory.totalMb
    const headroom = totalMb - dbcache - mempool - 2000  // 2GB system headroom
    if (headroom < 0) {
      findings.push({
        level: 'critical',
        code: 'memory_overcommit',
        title: 'dbcache + maxmempool exceed available RAM',
        detail: `dbcache=${dbcache} + maxmempool=${mempool} = ${dbcache + mempool} MB, but only ${totalMb} MB total. bitcoind will swap heavily or crash under load.`,
        fix: 'Reduce dbcache or maxmempool, or bump WSL memory cap (.wslconfig) on Windows.'
      })
    }
  }

  return findings
}

// Read raw bitcoin.conf for inspection (returns null on miss)
export function readConfRaw (datadir) {
  if (!datadir) return null
  const path = join(datadir, 'bitcoin.conf')
  if (!existsSync(path)) return null
  try { return readFileSync(path, 'utf8') } catch { return null }
}
