// Derive operational alerts from a snapshot.
// Returns: [{ level, code, message }]

export function deriveAlerts (snap) {
  const out = []

  // Disk
  if (snap.disk?.percentUsed != null) {
    const p = snap.disk.percentUsed
    if (p >= 95) out.push({ level: 'critical', code: 'disk_full', message: `Datadir disk at ${p}% — bitcoind will crash imminently. Expand the volume or prune harder.` })
    else if (p >= 85) out.push({ level: 'warn', code: 'disk_high', message: `Datadir at ${p}% used (${formatBytes(snap.disk.freeBytes)} free). Consider expanding.` })
  }

  // Sync
  if (snap.chain && snap.rates.blocksPerMin === 0 && snap.bitcoind?.pcpu != null && snap.bitcoind.pcpu < 5) {
    out.push({ level: 'warn', code: 'sync_idle', message: 'No blocks advancing and bitcoind CPU is idle. Check connectivity and the log.' })
  }

  // Peers
  if (snap.peerSummary?.total != null && snap.peerSummary.total < 4) {
    out.push({ level: 'warn', code: 'peers_low', message: `Only ${snap.peerSummary.total} peers connected. Healthy is ≥8.` })
  }

  // Mempool capacity
  if (snap.mempool?.bytes != null && snap.mempool?.maxmempool != null) {
    const pct = snap.mempool.bytes / snap.mempool.maxmempool
    if (pct > 0.9) out.push({ level: 'warn', code: 'mempool_full', message: `Mempool at ${Math.round(pct * 100)}% of capacity.` })
  }

  // RPC error
  if (snap.chainError) {
    out.push({ level: 'critical', code: 'rpc_down', message: `RPC unreachable: ${snap.chainError}` })
  }

  // Pruning lag — only alert when REALLY behind (the Resources card always shows the
  // current value as a row, so the alert is reserved for "this looks stuck."
  if (snap.chain?.pruned && snap.chain?.pruneheight != null && snap.chain?.blocks != null) {
    const window = snap.chain.blocks - snap.chain.pruneheight
    if (window > 25000) {
      out.push({
        level: 'warn',
        code: 'prune_stalled',
        message: `Prune window is ${window.toLocaleString()} blocks — much higher than expected. Pruning thread may be stalled. After IBD this should drop.`
      })
    }
  }

  // Fork / stall detection — compare our height to peer-reported heights.
  // Only meaningful once we have headers (i.e., past initial header sync).
  if (Array.isArray(snap.peers) && snap.peers.length >= 4 && snap.chain?.headers) {
    const reported = snap.peers
      .map(p => p.synced_headers)
      .filter(h => typeof h === 'number' && h > 0)
    if (reported.length >= 4) {
      reported.sort((a, b) => a - b)
      const median = reported[Math.floor(reported.length / 2)]
      const ours = snap.chain.headers
      // If our headers are well behind the network median, we may have stalled
      if (median - ours > 6) {
        out.push({
          level: 'warn',
          code: 'headers_behind',
          message: `Most peers report header height ~${median.toLocaleString()} but we're at ${ours.toLocaleString()} — possibly stalled.`
        })
      }
      // If our headers are well ahead, we may be on a divergent branch (rare, worth flagging)
      else if (ours - median > 6) {
        out.push({
          level: 'warn',
          code: 'headers_ahead',
          message: `Our header height (${ours.toLocaleString()}) is ${ours - median} ahead of peer median (${median.toLocaleString()}) — possible fork or peer issue.`
        })
      }
    }
  }

  return out
}

function formatBytes (b) {
  if (b == null) return '?'
  const gb = b / 1024 / 1024 / 1024
  if (gb >= 1) return `${gb.toFixed(1)} GB`
  const mb = b / 1024 / 1024
  return `${mb.toFixed(1)} MB`
}
