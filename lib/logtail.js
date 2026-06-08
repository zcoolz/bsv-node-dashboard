// Tails bitcoind.log into a small in-memory ring buffer.
// No disk persistence — purely ephemeral.
// Pushes new lines to subscribers (used for SSE streaming to the frontend).

import { createReadStream, statSync, existsSync, openSync, readSync, closeSync } from 'node:fs'

export class LogTail {
  constructor (logPath, { capacity = 500, pollMs = 1000 } = {}) {
    this.logPath = logPath
    this.capacity = capacity
    this.pollMs = pollMs
    this.buffer = []          // ring buffer of recent lines
    this.listeners = new Set()
    this.position = 0
    this.lastSize = 0
    this.started = false
  }

  start () {
    if (this.started) return
    this.started = true
    if (existsSync(this.logPath)) {
      try {
        this.position = statSync(this.logPath).size
        this.lastSize = this.position
        this.backfillFromEnd(64 * 1024)   // pre-load buffer with last ~64KB of the file
      } catch {}
    }
    this.timer = setInterval(() => this.poll(), this.pollMs)
  }

  // Read the tail of the log file at startup so the buffer isn't empty after restarts.
  // Operators expect to see recent log lines immediately, not have to wait for the next
  // bitcoind log entry (which at-tip can be ~10 minutes apart).
  backfillFromEnd (bytes = 64 * 1024) {
    try {
      const stat = statSync(this.logPath)
      const readBytes = Math.min(bytes, stat.size)
      if (readBytes <= 0) return
      const fd = openSync(this.logPath, 'r')
      const buf = Buffer.alloc(readBytes)
      readSync(fd, buf, 0, readBytes, stat.size - readBytes)
      closeSync(fd)
      const text = buf.toString('utf8').replace(/\r/g, '\n')
      const lines = text.split('\n').filter(l => l.length)
      // Drop first line (likely partial since we started mid-file)
      const tail = lines.slice(1, this.capacity)
      for (const line of tail) this.buffer.push(line)
    } catch {}
  }

  stop () {
    if (this.timer) clearInterval(this.timer)
    this.started = false
  }

  poll () {
    if (!existsSync(this.logPath)) return
    let size
    try { size = statSync(this.logPath).size } catch { return }

    if (size === this.lastSize) return
    if (size < this.lastSize) {
      // log rotated / truncated — reset
      this.position = 0
    }
    this.lastSize = size
    if (size <= this.position) return

    const stream = createReadStream(this.logPath, {
      start: this.position,
      end: size - 1,
      encoding: 'utf8'
    })
    let chunk = ''
    stream.on('data', d => { chunk += d })
    stream.on('end', () => {
      this.position = size
      // bitcoind logs may have embedded CRs from progress lines — split on both
      const lines = chunk.replace(/\r/g, '\n').split('\n').filter(l => l.length)
      for (const line of lines) this.publish(line)
    })
    stream.on('error', () => {})
  }

  publish (line) {
    this.buffer.push(line)
    if (this.buffer.length > this.capacity) this.buffer.shift()
    for (const cb of this.listeners) {
      try { cb(line) } catch {}
    }
  }

  recent (n = 100) {
    return this.buffer.slice(-n)
  }

  subscribe (cb) {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
}
