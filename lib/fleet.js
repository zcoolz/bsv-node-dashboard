// Fleet — periodic polling of additional remote bitcoind nodes.
// Config: ~/.bsv-node-dashboard/fleet.json
//   [
//     { "type": "bitcoind", "name": "node-2", "rpcUrl": "http://10.0.0.5:8332/", "rpcAuth": "user:pass" }
//   ]

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME = process.env.DASHBOARD_HOME || join(homedir(), '.bsv-node-dashboard')
const FLEET_PATH = join(HOME, 'fleet.json')

const POLL_MS = 30_000  // every 30s — fleet polling is lighter than tick polling

export class Fleet {
  constructor () {
    mkdirSync(HOME, { recursive: true })
    this.config = this.loadConfig()
    this.state = new Map()  // name → { lastPoll, lastOk, status, error }
    this.timer = null
  }

  loadConfig () {
    if (!existsSync(FLEET_PATH)) {
      writeFileSync(FLEET_PATH, JSON.stringify([], null, 2), { mode: 0o600 })
      return []
    }
    try { return JSON.parse(readFileSync(FLEET_PATH, 'utf8')) || [] }
    catch { return [] }
  }

  saveConfig (next) {
    if (!Array.isArray(next)) throw new Error('fleet config must be an array')
    this.config = next
    writeFileSync(FLEET_PATH, JSON.stringify(next, null, 2), { mode: 0o600 })
    return this.config
  }

  publicConfig () {
    // strip secrets before returning
    return this.config.map(n => ({
      type: n.type,
      name: n.name,
      rpcUrl: n.rpcUrl || null,
      statusUrl: n.statusUrl || null,
      hasAuth: !!(n.rpcAuth || n.statusSecret)
    }))
  }

  start () {
    if (this.timer) return
    this.poll()
    this.timer = setInterval(() => this.poll(), POLL_MS)
  }

  stop () {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async poll () {
    await Promise.all(this.config.map(async (node) => {
      const t = Date.now()
      try {
        if (node.type !== 'bitcoind') throw new Error(`unsupported type: ${node.type}`)
        const status = await this.pollBitcoind(node)
        this.state.set(node.name, { lastPoll: t, lastOk: t, status, error: null })
      } catch (err) {
        const prev = this.state.get(node.name) || {}
        this.state.set(node.name, { ...prev, lastPoll: t, status: null, error: err.message })
      }
    }))
  }

  async pollBitcoind (node) {
    if (!node.rpcUrl) throw new Error('rpcUrl required')
    const res = await fetch(node.rpcUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': node.rpcAuth ? 'Basic ' + Buffer.from(node.rpcAuth).toString('base64') : undefined
      },
      body: JSON.stringify({ jsonrpc: '1.0', id: 'fleet', method: 'getblockchaininfo', params: [] }),
      signal: AbortSignal.timeout(5000)
    })
    const body = await res.json()
    if (body.error) throw new Error(body.error.message || 'rpc error')
    const c = body.result
    return {
      kind: 'bitcoind',
      height: c.blocks,
      headers: c.headers,
      progress: c.verificationprogress,
      behind: Math.max(0, c.headers - c.blocks),
      synced: (c.headers - c.blocks) <= 1 && c.verificationprogress > 0.9999
    }
  }

  snapshot () {
    return this.config.map(node => {
      const s = this.state.get(node.name) || {}
      return {
        type: node.type,
        name: node.name,
        url: node.rpcUrl || node.statusUrl,
        lastPoll: s.lastPoll || null,
        lastOk: s.lastOk || null,
        status: s.status || null,
        error: s.error || null
      }
    })
  }
}
