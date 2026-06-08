#!/usr/bin/env node
// bsv-node-dashboard — single-binary-ish HTTP server.
// Routes:
//   GET /                    → public/index.html
//   GET /style.css /app.js   → static
//   GET /api/snapshot        → latest snapshot
//   GET /api/history         → last N snapshots (compact projection)
//   GET /api/alerts          → derived alerts only
//   GET /healthz             → liveness probe

import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveDatadir, loadBitcoinConf, dashboardPort, dashboardHost } from './lib/config.js'
import { RpcClient } from './lib/rpc.js'
import { Collector } from './lib/collector.js'
import { History } from './lib/history.js'
import { deriveAlerts } from './lib/alerts.js'
import { LogTail } from './lib/logtail.js'
import { loadOrCreateSecret, checkAuth } from './lib/auth.js'
import { PersistentHistory } from './lib/persistent-history.js'
import { ActionHandler } from './lib/actions.js'
import { Notifier } from './lib/notifier.js'
import { Fleet } from './lib/fleet.js'
import { GeoIP } from './lib/geoip.js'
import { runAudit, readConfRaw } from './lib/audit.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = join(__dirname, 'public')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon'
}

// ── boot ──────────────────────────────────────────────────────────
const datadir = resolveDatadir()
const conf = loadBitcoinConf(datadir)

if (!conf.exists) {
  console.error(`bitcoin.conf not found at ${conf.confPath}`)
  console.error(`Pass --datadir=<path> or set BITCOIND_DATADIR.`)
  process.exit(1)
}
if (!conf.rpcuser || !conf.rpcpassword) {
  console.error(`rpcuser/rpcpassword missing in ${conf.confPath}`)
  process.exit(1)
}

console.log(`[boot] datadir = ${datadir}`)
console.log(`[boot] RPC     = http://${conf.rpchost}:${conf.rpcport}/`)

const rpc = new RpcClient(conf)
const actions = new ActionHandler(rpc, datadir)
const collector = new Collector(rpc, datadir, actions)
const history = new History(720)        // ~1 hour at 10s tick = 2 hours
const persistentHistory = new PersistentHistory()
const notifier = new Notifier()
const fleet = new Fleet()
fleet.start()
const geoip = new GeoIP()
const logTail = new LogTail(join(datadir, 'bitcoind.log'), { capacity: 500, pollMs: 1000 })
logTail.start()
const SECRET = loadOrCreateSecret()
console.log(`[boot] operator secret: ${SECRET}`)
console.log(`[boot] saved to ${process.env.DASHBOARD_HOME || (process.env.HOME + '/.bsv-node-dashboard')}/secret`)

let latest = null
let lastError = null

// 10s tick — keeps RPC pressure low. Frontend polls /api/snapshot at the same cadence.
const TICK_MS = 10000
async function tick () {
  try {
    const snap = await collector.snapshot()
    // GeoIP: kick off async lookup for any uncached peer IPs (best-effort, fire-and-forget)
    if (Array.isArray(snap.peers)) {
      const ips = snap.peers.map(p => GeoIP.parseIp(p.addr)).filter(Boolean)
      geoip.lookupBatch(ips).catch(() => {})
      snap.peers = geoip.decorate(snap.peers)
    }
    latest = snap
    history.push(snap)
    persistentHistory.ingest(snap)
    notifier.observe(snap)
    lastError = null
  } catch (err) {
    lastError = err.message
    console.error('[tick] error:', err.message)
  }
}

// kick first tick immediately so /api/snapshot has data ASAP
tick()
setInterval(tick, TICK_MS)

// ── http ──────────────────────────────────────────────────────────
const port = dashboardPort()
const host = dashboardHost()

function serveStatic (path, res) {
  const filePath = join(PUBLIC_DIR, path === '/' ? 'index.html' : path)
  if (!filePath.startsWith(PUBLIC_DIR) || !existsSync(filePath)) {
    res.writeHead(404); res.end('Not found'); return
  }
  const ext = extname(filePath)
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache, must-revalidate',  // always check for updates
    'Pragma': 'no-cache'
  })
  res.end(readFileSync(filePath))
}

function json (res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  const path = url.pathname

  if (path === '/healthz') return json(res, 200, { ok: true, lastError })
  if (path === '/api/snapshot') {
    if (!latest) return json(res, 503, { error: 'no snapshot yet', lastError })
    return json(res, 200, { snapshot: latest, alerts: deriveAlerts(latest) })
  }
  if (path === '/api/history') {
    return json(res, 200, { series: history.series(), capacity: history.capacity, size: history.size() })
  }

  // GET /api/history/persistent?window=<ms> — 7-day rolling series persisted to disk
  if (path === '/api/history/persistent') {
    const win = parseInt(url.searchParams.get('window') || String(24 * 60 * 60 * 1000), 10)
    return json(res, 200, { series: persistentHistory.series(win), size: persistentHistory.size() })
  }

  // GET /api/audit — config audit (operator hygiene checks)
  if (req.method === 'GET' && path === '/api/audit') {
    const confRaw = readConfRaw(datadir)
    const findings = runAudit({
      datadir,
      conf: { raw: confRaw, ...conf },
      snapshot: latest
    })
    return json(res, 200, { findings })
  }

  // GET /api/fleet — current fleet state (no secrets)
  if (req.method === 'GET' && path === '/api/fleet') {
    return json(res, 200, { config: fleet.publicConfig(), state: fleet.snapshot() })
  }

  // POST /api/fleet — replace fleet config (requires auth)
  if (req.method === 'POST' && path === '/api/fleet') {
    if (!checkAuth(req, url, SECRET)) {
      return json(res, 401, { ok: false, message: 'Unauthorized.' })
    }
    let body = ''
    for await (const c of req) body += c
    try {
      const next = JSON.parse(body || '[]')
      fleet.saveConfig(next)
      fleet.poll().catch(() => {})
      return json(res, 200, { ok: true, config: fleet.publicConfig() })
    } catch (err) {
      return json(res, 400, { ok: false, message: err.message })
    }
  }

  // GET /api/notifier — current notifier config (masked tokens)
  if (req.method === 'GET' && path === '/api/notifier') {
    return json(res, 200, notifier.publicConfig())
  }

  // POST /api/notifier — update notifier config (requires auth)
  // POST /api/notifier/test — fire a test notification (requires auth)
  if (req.method === 'POST' && path.startsWith('/api/notifier')) {
    if (!checkAuth(req, url, SECRET)) {
      return json(res, 401, { ok: false, message: 'Unauthorized.' })
    }
    if (path === '/api/notifier/test') {
      await notifier.test()
      return json(res, 200, { ok: true, message: 'Test notification fired.' })
    }
    if (path === '/api/notifier') {
      let body = ''
      for await (const c of req) body += c
      try {
        const next = JSON.parse(body || '{}')
        const saved = notifier.saveConfig(next)
        return json(res, 200, { ok: true, config: notifier.publicConfig() })
      } catch (err) {
        return json(res, 400, { ok: false, message: 'Invalid JSON' })
      }
    }
  }

  // POST /api/action/* — mutating actions, requires operator secret.
  if (req.method === 'POST' && path.startsWith('/api/action/')) {
    if (!checkAuth(req, url, SECRET)) {
      return json(res, 401, { ok: false, message: 'Unauthorized. Provide operator secret via Bearer or ?auth=' })
    }
    const action = path.slice('/api/action/'.length)
    let result
    if (action === 'stop')        result = await actions.stop()
    else if (action === 'start')  result = await actions.start()
    else if (action === 'disconnect') {
      // body has { addr }
      let body = ''
      for await (const c of req) body += c
      try {
        const { addr } = JSON.parse(body || '{}')
        result = await actions.disconnectPeer(addr)
      } catch (err) {
        result = { ok: false, message: 'Invalid JSON body' }
      }
    }
    else return json(res, 404, { ok: false, message: 'Unknown action' })
    return json(res, result.ok ? 200 : 500, result)
  }
  if (path === '/api/alerts') {
    return json(res, 200, { alerts: latest ? deriveAlerts(latest) : [] })
  }

  // GET /api/block/:hash — full block header for inspector modal
  const blockMatch = path.match(/^\/api\/block\/([0-9a-fA-F]{64})$/)
  if (req.method === 'GET' && blockMatch) {
    try {
      const hdr = await rpc.call('getblockheader', [blockMatch[1], true])
      return json(res, 200, { ok: true, header: hdr })
    } catch (err) {
      return json(res, 500, { ok: false, message: err.message })
    }
  }

  // GET /api/log/recent — initial backfill of last N lines
  if (path === '/api/log/recent') {
    const n = parseInt(url.searchParams.get('n') || '100', 10)
    return json(res, 200, { lines: logTail.recent(Math.min(n, 500)) })
  }

  // GET /api/log/stream — SSE: send recent buffer then push new lines
  if (path === '/api/log/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    })
    // initial backfill
    for (const line of logTail.recent(100)) {
      res.write(`data: ${JSON.stringify(line)}\n\n`)
    }
    // heartbeat every 20s so proxies don't close us
    const hb = setInterval(() => { try { res.write(':heartbeat\n\n') } catch {} }, 20000)
    const unsubscribe = logTail.subscribe((line) => {
      try { res.write(`data: ${JSON.stringify(line)}\n\n`) } catch {}
    })
    req.on('close', () => { unsubscribe(); clearInterval(hb) })
    return
  }

  // static
  if (req.method === 'GET') return serveStatic(path, res)
  res.writeHead(405); res.end('Method not allowed')
})

server.listen(port, host, () => {
  console.log(`[boot] dashboard ready: http://${host}:${port}/`)
})

// Flush history on graceful shutdown
function shutdown () {
  console.log('[shutdown] flushing persistent history...')
  persistentHistory.flush()
  logTail.stop()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
