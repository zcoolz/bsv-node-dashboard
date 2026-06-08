// One tick = one snapshot of every measurable stat.

import {
  findBitcoindPid, readBitcoindIo, readBitcoindProcess,
  readSystemMemory, readDiskUsage, readSystemLoad, readCpuCount,
  readSystemInfo, readCpuModel
} from './proc.js'

export class Collector {
  constructor (rpc, datadir, actionHandler = null) {
    this.rpc = rpc
    this.datadir = datadir
    this.actionHandler = actionHandler
    this.pid = findBitcoindPid()
    this.lastTick = null
    // Static system info, captured once at boot.
    this.systemInfo = { ...readSystemInfo(), cpuModel: readCpuModel() }
    // Recent-blocks cache (refreshed every 30s, not every tick — RPC heavy)
    this.recentBlocks = []
    this.recentBlocksRefreshedAt = 0
    // Disk growth tracking — sliding 1-hour window
    this.diskHistory = [] // [{ t, usedBytes }]
    // Mempool details cache (fee histogram + top txs by fee)
    this.feeHistogram = null
    this.topTxs = []
    this.feeHistogramAt = 0
  }

  // Recent blocks — uses getblockheader (cheap) regardless of sync state.
  // Headers are already validated/in-memory by bitcoind, so this is light.
  async refreshRecentBlocks (tipHeight, mode, n = 10) {
    const now = Date.now()
    // 20s TTL — short enough to feel responsive, light enough not to load bitcoind.
    const ttl = 20_000
    if (now - this.recentBlocksRefreshedAt < ttl && this.recentBlocks.length) return
    try {
      const heights = []
      for (let h = tipHeight; h > tipHeight - n && h > 0; h--) heights.push(h)
      const results = []
      for (const h of heights) {
        const hash = await this.rpc.call('getblockhash', [h]).catch(() => null)
        if (!hash) continue
        const hdr = await this.rpc.call('getblockheader', [hash, true]).catch(() => null)
        if (hdr) results.push({
          height: hdr.height, time: hdr.time,
          hash: hdr.hash,
          size: hdr.size || null,
          txs: hdr.nTx || hdr.num_tx || null,
          version: hdr.version, difficulty: hdr.difficulty,
          merkleroot: hdr.merkleroot, bits: hdr.bits, nonce: hdr.nonce
        })
      }
      this.recentBlocks = results
      this.recentBlocksRefreshedAt = now
    } catch {}
  }

  // Fee histogram + top txs — only when near-tip or caught-up.
  // On BSV the mempool is usually small, so getrawmempool true is fine post-IBD.
  async refreshMempoolDetails (mode) {
    if (mode !== 'caught-up' && mode !== 'near-tip') {
      this.feeHistogram = null
      this.topTxs = []
      return
    }
    const now = Date.now()
    if (now - this.feeHistogramAt < 10_000 && this.feeHistogram) return  // 10s TTL — feels live
    try {
      const raw = await this.rpc.call('getrawmempool', [true])
      // Buckets tuned for BSV's low-fee reality (most txs are sub-1 sat/byte)
      const buckets = { '<0.01': 0, '0.01-0.1': 0, '0.1-1': 0, '1-10': 0, '10+': 0 }
      const rows = []
      for (const [txid, entry] of Object.entries(raw)) {
        // BSV bitcoind returns `fee` in BSV units (not satoshis) — convert to sats then sat/byte.
        const fee = entry?.fees?.base ?? entry?.fee ?? 0
        const size = entry?.size || entry?.vsize || 1
        const satPerByte = (fee * 1e8) / size
        if (satPerByte < 0.01)      buckets['<0.01']++
        else if (satPerByte < 0.1)  buckets['0.01-0.1']++
        else if (satPerByte < 1)    buckets['0.1-1']++
        else if (satPerByte < 10)   buckets['1-10']++
        else                        buckets['10+']++
        rows.push({ txid, size, fee, satPerByte })
      }
      rows.sort((a, b) => b.satPerByte - a.satPerByte)
      this.feeHistogram = buckets
      this.topTxs = rows.slice(0, 10)
      this.feeHistogramAt = now
    } catch {
      this.feeHistogram = null
      this.topTxs = []
    }
  }

  trackDiskGrowth (disk) {
    if (!disk?.usedBytes) return null
    const now = Date.now()
    this.diskHistory.push({ t: now, usedBytes: disk.usedBytes })
    // keep only last 60 minutes
    const cutoff = now - 60 * 60 * 1000
    this.diskHistory = this.diskHistory.filter(d => d.t > cutoff)
    if (this.diskHistory.length < 2) return null
    const first = this.diskHistory[0]
    const dtSec = (now - first.t) / 1000
    if (dtSec < 60) return null
    const dBytes = disk.usedBytes - first.usedBytes
    const bytesPerSec = dBytes / dtSec
    return {
      bytesPerSec,
      gbPerDay: bytesPerSec * 86400 / 1024 / 1024 / 1024
    }
  }

  async snapshot () {
    const t = Date.now()

    // Refresh PID if lost (bitcoind may have restarted)
    if (!this.pid || !readBitcoindProcess(this.pid)) {
      const fresh = findBitcoindPid()
      if (fresh !== this.pid) {
        // Reset rate state — old lastTick's io counters are from a dead process
        this.lastTick = null
      }
      this.pid = fresh
    }
    // Cache the binary path for Start-action recovery after bitcoind exits.
    if (this.pid && this.actionHandler) this.actionHandler.observePath(this.pid)

    // Sequential then parallel: one getblockchaininfo first, then everything else in parallel.
    // This cuts duplicate calls and limits peak RPC concurrency.
    const chain = await this.rpc.call('getblockchaininfo').catch(e => ({ __error: e.message }))
    const [mempool, net, peers, system, netTotals] = await Promise.all([
      this.rpc.call('getmempoolinfo').catch(e => ({ __error: e.message })),
      this.rpc.call('getnetworkinfo').catch(e => ({ __error: e.message })),
      this.rpc.call('getpeerinfo').catch(e => ({ __error: e.message })),
      this.rpc.call('getmemoryinfo').catch(() => null),
      this.rpc.call('getnettotals').catch(() => null)
    ])
    // Tip blockstats — redundant with recentBlocks[0], skip for now.
    const txstats = null

    const io = this.pid ? readBitcoindIo(this.pid) : null
    const proc = this.pid ? readBitcoindProcess(this.pid) : null
    const mem = readSystemMemory()
    const disk = readDiskUsage(this.datadir)
    const load = readSystemLoad()
    const cpuCount = readCpuCount()
    const diskGrowth = this.trackDiskGrowth(disk)

    // Fire-and-forget refresh of recent blocks (only fetches when AT TIP / NEAR TIP).
    // Computed below — preview the mode to pass in.
    let modeForRefresh = 'syncing'
    if (chain?.blocks != null && chain?.headers != null) {
      const behind = chain.headers - chain.blocks
      if (behind <= 1 && (chain.verificationprogress || 0) > 0.9999) modeForRefresh = 'caught-up'
      else if (behind <= 10) modeForRefresh = 'near-tip'
    }
    if (chain?.blocks) this.refreshRecentBlocks(chain.blocks, modeForRefresh).catch(() => {})
    this.refreshMempoolDetails(modeForRefresh).catch(() => {})

    // Derive rates against prior tick
    let blocksPerMin = null, mbPerMin = null
    if (this.lastTick && this.lastTick.chain?.blocks && chain?.blocks) {
      const dtSec = (t - this.lastTick.t) / 1000
      if (dtSec > 0) {
        blocksPerMin = (chain.blocks - this.lastTick.chain.blocks) / dtSec * 60
        if (io?.wchar && this.lastTick.io?.wchar) {
          const dw = io.wchar - this.lastTick.io.wchar
          mbPerMin = (dw / 1024 / 1024) / dtSec * 60
        }
      }
    }

    // Peer summary
    let peerSummary = null
    if (Array.isArray(peers)) {
      let inbound = 0, outbound = 0, atTip = 0
      for (const p of peers) {
        if (p.inbound) inbound++; else outbound++
        if (chain?.headers && p.synced_headers >= chain.headers) atTip++
      }
      peerSummary = { total: peers.length, inbound, outbound, atTip }
    }

    // ETA
    let etaSec = null
    if (chain?.blocks && chain?.headers && blocksPerMin > 0) {
      const remaining = chain.headers - chain.blocks
      etaSec = Math.round(remaining / blocksPerMin * 60)
    }

    // Mode classifier: caught-up / near-tip / syncing
    let mode = 'unknown'
    if (chain?.blocks != null && chain?.headers != null) {
      const behind = chain.headers - chain.blocks
      const vp = chain.verificationprogress || 0
      if (behind <= 1 && vp > 0.9999) mode = 'caught-up'
      else if (behind <= 10) mode = 'near-tip'
      else mode = 'syncing'
    }

    // bitcoindState — drives Stop/Start button enablement on the frontend.
    //   running:        PID alive AND RPC responding
    //   starting:       PID alive but RPC not yet up (post-launch verification)
    //   shutting-down:  PID alive but RPC unreachable AND log shows shutoff (we can't detect that cheaply, so use heuristic)
    //   stopped:        no PID
    let bitcoindState = 'unknown'
    if (!this.pid) bitcoindState = 'stopped'
    else if (chain?.__error) {
      // PID exists, RPC unreachable. Could be starting up OR shutting down. We can't easily tell.
      // Use elapsed time heuristic — if process is < 60s old, call it 'starting'; else 'shutting-down'.
      const etime = proc?.etime || ''
      const isYoung = /^(?:[0-5]?[0-9])$/.test(etime) || /^0?\d:\d\d$/.test(etime) && parseInt(etime.split(':')[0],10) === 0
      bitcoindState = isYoung ? 'starting' : 'shutting-down'
    }
    else bitcoindState = 'running'

    // Age of the chain tip block — uses the actual latest block's time when we have it,
    // falling back to mediantime (which can be 30-60 min behind on BSV).
    let tipAgeSec = null
    const latestBlock = this.recentBlocks?.[0]   // highest-height block we cached
    if (latestBlock?.time) {
      tipAgeSec = Math.round(Date.now() / 1000 - latestBlock.time)
    } else if (chain?.mediantime) {
      tipAgeSec = Math.round(Date.now() / 1000 - chain.mediantime)
    }

    const snap = {
      t,
      datadir: this.datadir,
      pid: this.pid,
      chain: chain?.__error ? null : chain,
      chainError: chain?.__error || null,
      mempool: mempool?.__error ? null : mempool,
      net: net?.__error ? null : net,
      netTotals: netTotals && !netTotals.__error ? netTotals : null,
      peers: Array.isArray(peers) ? peers : [],
      peerSummary,
      tipBlockStats: txstats,
      bitcoind: proc ? {
        ...proc,
        memoryMb: proc.rssKb ? Math.round(proc.rssKb / 1024) : null,
        memoryInfo: system && !system.__error ? system : null
      } : null,
      io,
      system: {
        memory: mem,
        load,
        cpuCount,
        ...this.systemInfo,
        bitcoindVersion: net?.subversion || null,
        protocolVersion: net?.protocolversion || null
      },
      disk,
      rates: { blocksPerMin, mbPerMin, etaSec, diskGrowth },
      mode,                    // 'caught-up' | 'near-tip' | 'syncing' | 'unknown'
      bitcoindState,           // 'running' | 'starting' | 'shutting-down' | 'stopped' | 'unknown'
      tipAgeSec,               // age of best block in seconds
      recentBlocks: this.recentBlocks,
      feeHistogram: this.feeHistogram,
      topTxs: this.topTxs || [],
      // For convenience on the frontend
      syncProgress: chain?.verificationprogress ?? null,
      heightBehind: (chain?.headers && chain?.blocks) ? chain.headers - chain.blocks : null
    }

    this.lastTick = { t, chain, io }
    return snap
  }
}
