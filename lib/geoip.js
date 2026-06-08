// Lightweight GeoIP lookups via ip-api.com batch endpoint.
// Free tier: 45 req/min per source. We cache aggressively (7 days) so the
// steady-state hit count is ~zero. Falls back gracefully if the service is
// unreachable or disabled.
//
// Privacy note: peer IPs are sent to ip-api.com over HTTP. Disable via:
//   {"geoip": {"enabled": false}}  in ~/.bsv-node-dashboard/geoip.json

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME       = process.env.DASHBOARD_HOME || join(homedir(), '.bsv-node-dashboard')
const CACHE_PATH = join(HOME, 'geoip-cache.json')
const CFG_PATH   = join(HOME, 'geoip.json')
const TTL_MS     = 7 * 24 * 60 * 60_000  // 7 days
const BATCH_MAX  = 100

export class GeoIP {
  constructor () {
    mkdirSync(HOME, { recursive: true })
    this.cache = this.loadCache()
    this.config = this.loadConfig()
    this.inflight = new Set()
  }

  loadConfig () {
    if (!existsSync(CFG_PATH)) {
      const def = { enabled: true, provider: 'ip-api.com' }
      writeFileSync(CFG_PATH, JSON.stringify(def, null, 2), { mode: 0o600 })
      return def
    }
    try { return JSON.parse(readFileSync(CFG_PATH, 'utf8')) }
    catch { return { enabled: true } }
  }

  loadCache () {
    if (!existsSync(CACHE_PATH)) return {}
    try { return JSON.parse(readFileSync(CACHE_PATH, 'utf8')) || {} }
    catch { return {} }
  }

  saveCache () {
    try { writeFileSync(CACHE_PATH, JSON.stringify(this.cache), { mode: 0o600 }) } catch {}
  }

  // Extract bare IP from an `addr` string like "1.2.3.4:8333" or "[::1]:8333"
  static parseIp (addr) {
    if (!addr) return null
    // IPv6 bracketed
    const v6 = addr.match(/^\[([0-9a-f:]+)\]/i)
    if (v6) return v6[1]
    // IPv4:port
    const v4 = addr.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})/)
    if (v4) return v4[1]
    // Hostname:port or raw
    const m = addr.match(/^([^:\s]+)/)
    return m ? m[1] : addr
  }

  get (ip) {
    const entry = this.cache[ip]
    if (!entry) return null
    if (Date.now() - entry.t > TTL_MS) return null
    return entry.v
  }

  // Look up multiple IPs in one batch. Returns the cache after refresh.
  async lookupBatch (ips) {
    if (!this.config.enabled) return this.cache
    const missing = []
    for (const ip of ips) {
      if (!ip || this.inflight.has(ip)) continue
      if (!this.get(ip)) missing.push(ip)
    }
    if (missing.length === 0) return this.cache
    missing.forEach(ip => this.inflight.add(ip))

    try {
      // ip-api.com batch — up to 100 per request
      const chunks = []
      for (let i = 0; i < missing.length; i += BATCH_MAX) {
        chunks.push(missing.slice(i, i + BATCH_MAX))
      }
      for (const chunk of chunks) {
        const res = await fetch('http://ip-api.com/batch?fields=status,country,countryCode,city,lat,lon,query', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(chunk.map(q => ({ query: q }))),
          signal: AbortSignal.timeout(8000)
        })
        const arr = await res.json()
        if (!Array.isArray(arr)) continue
        for (const r of arr) {
          if (r.status !== 'success' || !r.query) continue
          this.cache[r.query] = {
            t: Date.now(),
            v: { country: r.country, countryCode: r.countryCode, city: r.city, lat: r.lat, lon: r.lon }
          }
        }
      }
      this.saveCache()
    } catch (err) {
      // Silent fail — geoip is best-effort
    } finally {
      missing.forEach(ip => this.inflight.delete(ip))
    }
    return this.cache
  }

  // Decorate a peers array with .geo {country, countryCode, city}.
  // Synchronous — uses cache only. Async lookup is fired separately.
  decorate (peers) {
    if (!Array.isArray(peers)) return peers
    return peers.map(p => {
      const ip = GeoIP.parseIp(p.addr)
      const geo = ip ? this.get(ip) : null
      return geo ? { ...p, geo } : p
    })
  }
}
