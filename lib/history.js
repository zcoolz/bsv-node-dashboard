// In-memory rolling buffer of snapshots. Compact projection for sparklines.
// MVP: in-memory only. Swap to SQLite later for persistence across restarts.

export class History {
  constructor (capacity = 720) {        // 720 ticks * 5s ≈ 1 hour
    this.capacity = capacity
    this.buf = []
  }

  push (snapshot) {
    this.buf.push(snapshot)
    if (this.buf.length > this.capacity) this.buf.shift()
  }

  // Light projection — just numbers, for charts.
  series () {
    return this.buf.map(s => ({
      t: s.t,
      height: s.chain?.blocks ?? null,
      blocksPerMin: s.rates.blocksPerMin,
      mbPerMin: s.rates.mbPerMin,
      pcpu: s.bitcoind?.pcpu ?? null,
      diskUsedBytes: s.disk?.usedBytes ?? null,
      mempoolBytes: s.mempool?.bytes ?? null,
      peers: s.peerSummary?.total ?? null
    }))
  }

  size () { return this.buf.length }
}
