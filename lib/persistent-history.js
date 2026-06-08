// 7-day rolling history persisted to disk as a JSON file.
// Sample at 60s intervals (downsampled from the 10s ticks). Only essential stats.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME = process.env.DASHBOARD_HOME || join(homedir(), '.bsv-node-dashboard')
const PATH = join(HOME, 'history.json')

const SAMPLE_INTERVAL_MS = 60_000          // sample every minute
const RETENTION_MS       = 7 * 24 * 60 * 60_000  // keep 7 days
const FLUSH_EVERY_MS     = 5 * 60_000      // flush to disk every 5 min (or on stop)

export class PersistentHistory {
  constructor () {
    this.buf = []
    this.lastSampleAt = 0
    this.lastFlushAt = 0
    this.dirty = false
    mkdirSync(HOME, { recursive: true })
    this.load()
  }

  load () {
    if (!existsSync(PATH)) return
    try {
      const text = readFileSync(PATH, 'utf8')
      const arr = JSON.parse(text)
      if (Array.isArray(arr)) this.buf = arr
    } catch {}
    this.prune()
  }

  flush () {
    if (!this.dirty) return
    try {
      writeFileSync(PATH, JSON.stringify(this.buf), { mode: 0o600 })
      this.dirty = false
      this.lastFlushAt = Date.now()
    } catch (err) {
      console.error('[history] flush failed:', err.message)
    }
  }

  prune () {
    const cutoff = Date.now() - RETENTION_MS
    let i = 0
    while (i < this.buf.length && this.buf[i].t < cutoff) i++
    if (i > 0) this.buf.splice(0, i)
  }

  ingest (snapshot) {
    const now = Date.now()
    if (now - this.lastSampleAt < SAMPLE_INTERVAL_MS) return
    this.lastSampleAt = now

    // Compact projection — only what charts will need
    this.buf.push({
      t: snapshot.t,
      height: snapshot.chain?.blocks ?? null,
      headers: snapshot.chain?.headers ?? null,
      progress: snapshot.syncProgress ?? null,
      blocksPerMin: snapshot.rates?.blocksPerMin ?? null,
      mbPerMin: snapshot.rates?.mbPerMin ?? null,
      pcpu: snapshot.bitcoind?.pcpu ?? null,
      rssMb: snapshot.bitcoind?.memoryMb ?? null,
      diskUsed: snapshot.disk?.usedBytes ?? null,
      diskPct: snapshot.disk?.percentUsed ?? null,
      mempoolBytes: snapshot.mempool?.bytes ?? null,
      peers: snapshot.peerSummary?.total ?? null,
      mode: snapshot.mode ?? null
    })
    this.dirty = true
    this.prune()

    if (now - this.lastFlushAt > FLUSH_EVERY_MS) this.flush()
  }

  // Returns the buffer optionally filtered to a window.
  // window in ms (default = full retention)
  series (windowMs = RETENTION_MS) {
    const cutoff = Date.now() - windowMs
    return this.buf.filter(d => d.t >= cutoff)
  }

  size () { return this.buf.length }
}
