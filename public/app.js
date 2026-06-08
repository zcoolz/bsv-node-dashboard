// Polls /api/snapshot every 5s and renders into the DOM. Vanilla, no framework.

const REFRESH_MS = 10000
const FMT = new Intl.NumberFormat('en-US')

const $ = (id) => document.getElementById(id)

function fmtBytes (b) {
  if (b == null) return '—'
  const units = ['B','KB','MB','GB','TB']
  let i = 0, n = b
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${n.toFixed(n >= 100 ? 0 : 1)} ${units[i]}`
}

function fmtSeconds (s) {
  if (s == null || !Number.isFinite(s)) return '—'
  if (s < 60) return `${Math.round(s)}s`
  if (s < 3600) return `${Math.floor(s/60)}m ${Math.round(s%60)}s`
  if (s < 86400) return `${Math.floor(s/3600)}h ${Math.round((s%3600)/60)}m`
  return `${Math.floor(s/86400)}d ${Math.round((s%86400)/3600)}h`
}

function fmtChainDate (mediantime) {
  if (!mediantime) return '—'
  return new Date(mediantime * 1000).toISOString().slice(0, 10)
}

function eraLabel (snap) {
  const h = snap?.chain?.blocks
  if (h == null) return '—'
  if (h < 760000) return 'pre-stress'
  if (h < 790000) return 'multi-GB stress'
  if (h < 870000) return 'high-tx'
  if (h < 920000) return 'post-density'
  return 'tip-region'
}

function setStatus (level, text) {
  $('status-dot').className = `dot ${level}`
  $('status-text').textContent = text
}

function setMode (mode) {
  const badge = $('mode-badge')
  const text = {
    'caught-up': 'AT TIP',
    'near-tip':  'NEAR TIP',
    'syncing':   'SYNCING',
    'unknown':   '—'
  }[mode] || mode
  badge.textContent = text
  badge.className = `mode-badge mode-${mode}`
}

function setHeroStat (i, label, value) {
  $(`hs${i}-l`).textContent = label
  $(`hs${i}-v`).textContent = value
}

function renderHero (s) {
  // Skip render entirely if essential chain data isn't present —
  // keeps the previous values visible during transient RPC errors instead of
  // flashing to 0/—. Last-good values persist in the DOM.
  if (!s.chain || s.chain.blocks == null) return

  const mode = s.mode || 'unknown'
  const heroEl = $('hero')
  const pctWrap = $('hero-pct-wrap')
  const pctNum = $('hero-pct')
  const pctSym = $('hero-pct-sym')
  const fill = $('hero-fill')

  // mode classes
  heroEl.classList.remove('hero-syncing', 'hero-near-tip', 'hero-caught-up')
  heroEl.classList.add(`hero-${mode}`)

  const pct = s.syncProgress != null ? s.syncProgress * 100 : 0
  fill.style.width = `${pct}%`

  const bpm = s.rates?.blocksPerMin
  const bpmStr = (bpm != null) ? bpm.toFixed(1) : '—'

  if (mode === 'caught-up') {
    // AT TIP: block height becomes the hero number, "◆" replaces "%"
    pctWrap.classList.add('tip-mode')
    pctNum.textContent = s.chain?.blocks != null ? FMT.format(s.chain.blocks) : '—'
    pctSym.textContent = '◆'
    setHeroStat(0, 'STATUS', 'AT TIP')
    setHeroStat(1, 'LAST BLOCK', fmtSeconds(s.tipAgeSec) + ' ago')
    setHeroStat(2, 'CHAIN DATE', fmtChainDate(s.chain?.mediantime))
    setHeroStat(3, 'PEERS', s.peerSummary?.total ?? '—')
    setHeroStat(4, 'MEMPOOL', s.mempool?.size != null ? `${FMT.format(s.mempool.size)} txs` : '—')
    setHeroStat(5, 'NETWORK HEIGHT', s.chain?.headers != null ? FMT.format(s.chain.headers) : '—')
    setHeroStat(6, 'BLOCKS/MIN', bpmStr)
  } else if (mode === 'near-tip') {
    pctWrap.classList.remove('tip-mode')
    pctNum.textContent = pct.toFixed(2)
    pctSym.textContent = '%'
    setHeroStat(0, 'HEIGHT', s.chain?.blocks != null ? FMT.format(s.chain.blocks) : '—')
    setHeroStat(1, 'HEADERS', s.chain?.headers != null ? FMT.format(s.chain.headers) : '—')
    setHeroStat(2, 'BEHIND', s.heightBehind != null ? `${s.heightBehind} block${s.heightBehind === 1 ? '' : 's'}` : '—')
    setHeroStat(3, 'BLOCKS/MIN', bpmStr)
    setHeroStat(4, 'CHAIN DATE', fmtChainDate(s.chain?.mediantime))
    setHeroStat(5, 'ETA', fmtSeconds(s.rates.etaSec))
    setHeroStat(6, 'STATUS', 'NEAR TIP')
  } else {
    // syncing (default)
    pctWrap.classList.remove('tip-mode')
    pctNum.textContent = pct.toFixed(2)
    pctSym.textContent = '%'
    setHeroStat(0, 'HEIGHT', s.chain?.blocks != null ? FMT.format(s.chain.blocks) : '—')
    setHeroStat(1, 'HEADERS', s.chain?.headers != null ? FMT.format(s.chain.headers) : '—')
    setHeroStat(2, 'BEHIND', s.heightBehind != null ? FMT.format(s.heightBehind) : '—')
    setHeroStat(3, 'BLOCKS/MIN', bpmStr)
    setHeroStat(4, 'CHAIN DATE', fmtChainDate(s.chain?.mediantime))
    setHeroStat(5, 'ETA', fmtSeconds(s.rates.etaSec))
    setHeroStat(6, 'ERA', eraLabel(s))
  }
}

function setResBar (fillId, valId, pct, valText, thresholds = {warn: 75, err: 90}) {
  const fill = $(fillId), val = $(valId)
  if (!fill || !val) return
  const p = Math.max(0, Math.min(100, pct))
  fill.style.width = `${p}%`
  fill.classList.remove('warn', 'err')
  if (p >= thresholds.err) fill.classList.add('err')
  else if (p >= thresholds.warn) fill.classList.add('warn')
  val.textContent = valText
}

function render (payload) {
  if (!payload || !payload.snapshot) {
    setStatus('warn', 'no data')
    return
  }
  const s = payload.snapshot

  // header
  setStatus('ok', 'live')
  setMode(s.mode || 'unknown')
  $('datadir').textContent = s.datadir || '—'
  $('refresh-ms').textContent = `${REFRESH_MS / 1000}s`

  // HERO — layout adapts by mode
  renderHero(s)

  // KPIs
  $('kpi-bpm').textContent = s.rates.blocksPerMin != null ? s.rates.blocksPerMin.toFixed(1) : '—'
  $('kpi-mbpm').textContent = s.rates.mbPerMin != null ? s.rates.mbPerMin.toFixed(0) : '—'
  $('kpi-peers').textContent = s.peerSummary?.total ?? '—'
  $('kpi-peers-sub').textContent = s.peerSummary
    ? `in ${s.peerSummary.inbound} · out ${s.peerSummary.outbound}` : '—'
  $('kpi-mempool').textContent = s.mempool?.size != null ? FMT.format(s.mempool.size) : '—'
  $('kpi-mempool-sub').textContent = s.mempool?.bytes != null ? fmtBytes(s.mempool.bytes) : 'txs'
  $('kpi-cpu').textContent = s.bitcoind?.pcpu != null ? `${s.bitcoind.pcpu.toFixed(0)}%` : '—'
  $('kpi-disk').textContent = s.disk?.percentUsed != null ? `${s.disk.percentUsed}%` : '—'
  $('kpi-disk-sub').textContent = s.disk?.freeBytes != null ? `${fmtBytes(s.disk.freeBytes)} free` : '—'

  // RESOURCES
  if (s.bitcoind?.pcpu != null && s.system?.cpuCount) {
    const pct = (s.bitcoind.pcpu / (s.system.cpuCount * 100)) * 100
    setResBar('res-cpu-fill', 'res-cpu-val', pct, `${s.bitcoind.pcpu.toFixed(0)}% / ${s.system.cpuCount * 100}%`)
  } else if (s.bitcoind?.pcpu != null) {
    setResBar('res-cpu-fill', 'res-cpu-val', s.bitcoind.pcpu, `${s.bitcoind.pcpu.toFixed(0)}%`)
  }
  if (s.system?.memory?.totalMb && s.system.memory.availableMb) {
    const used = s.system.memory.totalMb - s.system.memory.availableMb
    const pct = used / s.system.memory.totalMb * 100
    setResBar('res-ram-fill', 'res-ram-val', pct,
      `${(used/1024).toFixed(1)} / ${(s.system.memory.totalMb/1024).toFixed(0)} GB`)
  }
  if (s.disk?.percentUsed != null) {
    setResBar('res-disk-fill', 'res-disk-val', s.disk.percentUsed,
      `${fmtBytes(s.disk.usedBytes)} / ${fmtBytes(s.disk.totalBytes)}`,
      {warn: 75, err: 90})
  }
  if (s.mempool?.bytes != null && s.mempool?.maxmempool != null) {
    const pct = s.mempool.bytes / s.mempool.maxmempool * 100
    setResBar('res-mempool-fill', 'res-mempool-val', pct,
      `${fmtBytes(s.mempool.bytes)} / ${fmtBytes(s.mempool.maxmempool)}`)
  }
  const g = s.rates?.diskGrowth
  $('disk-growth-meta').textContent = g
    ? `disk: ${g.gbPerDay >= 0 ? '+' : ''}${g.gbPerDay.toFixed(1)} GB/day`
    : ''

  // Chain lag — how stale the chain tip we have is, in real time
  if (s.tipAgeSec != null) {
    const lagFill = $('res-lag-fill')
    const lagVal = $('res-lag-val')
    // Bar: fills proportionally up to 30 days of lag (then pegs full)
    const days = s.tipAgeSec / 86400
    const pct = Math.min(100, (days / 30) * 100)
    lagFill.style.width = `${pct}%`
    lagFill.classList.remove('warn', 'err')
    if (days > 7)      lagFill.classList.add('err')
    else if (days > 1) lagFill.classList.add('warn')
    lagVal.textContent = fmtSeconds(s.tipAgeSec) + ' behind'
  }

  // Prune window — only show if bitcoind is pruned
  if (s.chain?.pruned && s.chain?.pruneheight != null && s.chain?.blocks != null) {
    const pruneRow = $('prune-row')
    const pruneFill = $('res-prune-fill')
    const pruneVal = $('res-prune-val')
    const pruneDetail = $('prune-detail')
    pruneRow.style.display = 'grid'
    const window = s.chain.blocks - s.chain.pruneheight
    // bar fills proportionally up to a "comfortable" 5K-block target — beyond that, pegs full
    const pct = Math.min(100, (window / 5000) * 100)
    pruneFill.style.width = `${pct}%`
    pruneFill.classList.remove('warn', 'err')
    if (window > 25000)      pruneFill.classList.add('err')
    else if (window > 10000) pruneFill.classList.add('warn')
    pruneVal.textContent = `${FMT.format(window)} blocks`
    pruneDetail.textContent = `prune: keeping ${FMT.format(window)} blocks back to height ${FMT.format(s.chain.pruneheight)}`
  } else {
    $('prune-row').style.display = 'none'
    $('prune-detail').textContent = ''
  }

  // SYSTEM compact
  $('sys-bitcoind').textContent = s.system?.bitcoindVersion || '—'
  $('sys-hostname').textContent = s.system?.hostname || '—'
  $('sys-distro').textContent = s.system?.distro || '—'
  $('sys-cpu').textContent = s.system?.cpuModel ? s.system.cpuModel.replace('AMD ', '').replace(' Processor', '') : '—'
  $('sys-uptime').textContent = fmtSeconds(s.system?.systemUptimeSec)
  $('sys-pid').textContent = s.pid || '—'

  // PEERS
  $('peer-count').textContent = s.peerSummary?.total ?? '—'
  $('peers-in').textContent = s.peerSummary?.inbound ?? '—'
  $('peers-out').textContent = s.peerSummary?.outbound ?? '—'
  $('peers-tip').textContent = s.peerSummary?.atTip ?? '—'
  // Our node's lifetime bandwidth (across all peers, since bitcoind started)
  if (s.netTotals) {
    $('net-totals-recv').textContent = fmtBytes(s.netTotals.totalbytesrecv)
    $('net-totals-sent').textContent = fmtBytes(s.netTotals.totalbytessent)
  }
  renderPeerTable(s.peers || [])

  // RECENT BLOCKS
  renderRecentBlocks(s.recentBlocks)

  // MEMPOOL DETAIL (at-tip only)
  renderMempoolDetail(s.feeHistogram, s.topTxs || [])

  // ALERTS
  renderAlerts(payload.alerts || [])

  // CONTROLS — enablement driven by bitcoindState
  updateControlButtons(s.bitcoindState)
}

function updateControlButtons (state) {
  const stop = $('btn-stop'), start = $('btn-start')
  if (!stop || !start) return
  // If user hasn't unlocked, leave them disabled (auth gate handles it)
  if (!opSecret) {
    stop.disabled = start.disabled = true
    stop.title = start.title = 'Unlock with operator secret first'
    return
  }
  // State-aware enablement
  stop.disabled = state !== 'running'
  start.disabled = state !== 'stopped'
  const nf = $('btn-notifier')
  if (nf) nf.disabled = false
  const fl = $('btn-fleet')
  if (fl) fl.disabled = false

  const titles = {
    'running': { stop: 'Send graceful stop (~30-90s)', start: 'bitcoind is already running' },
    'starting': { stop: 'bitcoind is starting up', start: 'bitcoind is starting up' },
    'shutting-down': { stop: 'bitcoind is already shutting down', start: 'Wait for clean shutdown to complete' },
    'stopped': { stop: 'bitcoind is not running', start: 'Spawn bitcoind -daemon' },
    'unknown': { stop: 'State unknown', start: 'State unknown' }
  }
  const t = titles[state] || titles.unknown
  stop.title = t.stop
  start.title = t.start

  // Show state in result area if transient
  if (state === 'starting' || state === 'shutting-down') {
    $('ctl-result').textContent = `bitcoind state: ${state.replace('-', ' ')}…`
    $('ctl-result').className = 'control-result info'
  }
}

function renderPeerTable (peers) {
  const tbody = document.querySelector('#peer-table tbody')
  tbody.innerHTML = ''
  const sorted = [...peers].sort((a, b) => (b.synced_headers || 0) - (a.synced_headers || 0))
  for (const p of sorted.slice(0, 50)) {
    const tr = document.createElement('tr')
    const latency = p.pingtime != null ? `${(p.pingtime * 1000).toFixed(0)}ms` : '—'
    const geoCell = p.geo
      ? `<span title="${escapeHtml(p.geo.city || '')} ${escapeHtml(p.geo.country || '')}">${escapeHtml(p.geo.countryCode || '?')}</span>`
      : '—'
    const uaText = (p.subver || '?').replace(/\/Bitcoin SV:/, 'BSV ').replace(/\/$/, '')
    const uaCell = isLegacyUA(p.subver)
      ? `<span title="Pre-1.0 / legacy software (Bitcoin XT, Unlimited, or BSV 0.x)">🦴</span> ${escapeHtml(uaText)}`
      : escapeHtml(uaText)
    tr.innerHTML = `
      <td>${escapeHtml(p.addr || '?')}</td>
      <td>${geoCell}</td>
      <td>${uaCell}</td>
      <td>${FMT.format(p.synced_headers || 0)}</td>
      <td>${latency}</td>
      <td>${fmtBytes(p.bytesrecv)}</td>
      <td>${fmtBytes(p.bytessent)}</td>
    `
    tbody.appendChild(tr)
  }
}

function isLegacyUA (subver) {
  if (!subver) return false
  if (/Bitcoin XT/i.test(subver))         return true
  if (/Bitcoin Unlimited/i.test(subver))  return true
  if (/Bitcoin SV:0\./i.test(subver))     return true
  return false
}

function renderRecentBlocks (blocks) {
  const tbody = document.querySelector('#recent-blocks-table tbody')
  if (!tbody) return
  tbody.innerHTML = ''
  if (!blocks || blocks.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" style="color:var(--text-faint);text-align:center;padding:14px">—</td></tr>'
    return
  }
  for (const b of [...blocks].sort((a, b) => b.height - a.height)) {
    const age = Math.round(Date.now() / 1000 - b.time)
    const tr = document.createElement('tr')
    tr.className = 'block-row'
    tr.dataset.hash = b.hash || ''
    tr.dataset.height = b.height
    tr.innerHTML = `
      <td>${FMT.format(b.height)}</td>
      <td title="${new Date(b.time * 1000).toISOString()}">${fmtSeconds(age)}</td>
      <td>${fmtBytes(b.size)}</td>
      <td>${FMT.format(b.txs || 0)}</td>
    `
    tr.addEventListener('click', () => openBlockInspector(b))
    tbody.appendChild(tr)
  }
}

// ── block inspector ────────────────────────────────────────────────
async function openBlockInspector (b) {
  const modal = $('block-modal')
  $('bi-height').textContent = FMT.format(b.height)
  $('bi-hash').textContent = b.hash || '—'
  $('bi-time').textContent = b.time ? new Date(b.time * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '—'
  $('bi-size').textContent = b.size ? fmtBytes(b.size) : '—'
  $('bi-txs').textContent = b.txs != null ? FMT.format(b.txs) : '—'
  $('bi-version').textContent = b.version != null ? `0x${b.version.toString(16)}` : '—'
  $('bi-difficulty').textContent = b.difficulty != null ? FMT.format(Math.round(b.difficulty)) : '—'
  $('bi-merkle').textContent = b.merkleroot || '—'
  $('bi-bits').textContent = b.bits || '—'
  $('bi-nonce').textContent = b.nonce != null ? FMT.format(b.nonce) : '—'
  $('bi-prev').textContent = '—'
  modal.style.display = 'block'

  // Fetch fuller details (previousblockhash etc.) from server
  if (b.hash) {
    try {
      const res = await fetch(`/api/block/${b.hash}`)
      const data = await res.json()
      if (data.ok && data.header) {
        $('bi-prev').textContent = data.header.previousblockhash || '—'
      }
    } catch {}
  }
}
function renderMempoolDetail (histogram, topTxs) {
  const card = $('mempool-detail')
  if (!card) return
  if (!histogram || (topTxs.length === 0 && Object.values(histogram).every(v => v === 0))) {
    card.style.display = 'none'
    return
  }
  card.style.display = 'block'

  // Histogram bars (BSV-tuned buckets)
  const order = ['<0.01', '0.01-0.1', '0.1-1', '1-10', '10+']
  const max = Math.max(1, ...order.map(k => histogram[k] || 0))
  $('fee-bars').innerHTML = order.map(k => {
    const v = histogram[k] || 0
    const pct = v / max * 100
    return `<div class="fee-row">
      <span class="fee-label">${k}</span>
      <div class="fee-bar-track"><div class="fee-bar" style="width:${pct}%"></div></div>
      <span class="fee-val">${FMT.format(v)}</span>
    </div>`
  }).join('')

  // Top txs table — full txids, click to copy
  const tbody = document.querySelector('#top-txs-table tbody')
  tbody.innerHTML = ''
  for (const tx of topTxs.slice(0, 5)) {
    const tr = document.createElement('tr')
    tr.innerHTML = `
      <td class="mono-full" title="click to copy" data-txid="${escapeHtml(tx.txid)}">${escapeHtml(tx.txid)}</td>
      <td>${fmtBytes(tx.size)}</td>
      <td>${tx.satPerByte.toFixed(2)}</td>
    `
    tr.querySelector('.mono-full').addEventListener('click', (e) => {
      navigator.clipboard?.writeText(e.target.dataset.txid)
      e.target.style.color = 'var(--accent)'
      setTimeout(() => { e.target.style.color = '' }, 600)
    })
    tbody.appendChild(tr)
  }
}

$('block-close').addEventListener('click', () => { $('block-modal').style.display = 'none' })
$('block-modal').addEventListener('click', (e) => {
  if (e.target.classList.contains('modal-backdrop')) $('block-modal').style.display = 'none'
})

function renderAlerts (alerts) {
  const ul = $('alerts-list')
  if (!alerts.length) {
    ul.innerHTML = '<li class="ok">All clear.</li>'
    return
  }
  ul.innerHTML = alerts.map(a => `<li class="${a.level}">${escapeHtml(a.message)}</li>`).join('')
}

function escapeHtml (s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]))
}

// ── chart: blocks/min sparkline ──
async function renderChart () {
  try {
    const res = await fetch('/api/history')
    const { series } = await res.json()
    drawSparkline('chart-bpm', series.map(s => s.blocksPerMin || 0))
  } catch {}
}

function drawSparkline (canvasId, data) {
  const canvas = $(canvasId)
  if (!canvas || !data.length) return
  // Match canvas pixel size to displayed size for crisp drawing
  const rect = canvas.getBoundingClientRect()
  canvas.width = rect.width * 2
  canvas.height = rect.height * 2
  const ctx = canvas.getContext('2d')
  ctx.scale(2, 2)
  const W = rect.width, H = rect.height
  ctx.clearRect(0, 0, W, H)
  const max = Math.max(1, ...data)
  const stepX = W / Math.max(1, data.length - 1)

  // gradient fill underneath
  const grad = ctx.createLinearGradient(0, 0, 0, H)
  const css = getComputedStyle(document.documentElement)
  const accent = css.getPropertyValue('--accent').trim() || '#5ee5a7'
  grad.addColorStop(0, accent + '55')
  grad.addColorStop(1, 'transparent')

  ctx.beginPath()
  data.forEach((v, i) => {
    const x = i * stepX
    const y = H - (v / max) * (H - 6) - 3
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
  })
  ctx.strokeStyle = accent
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath()
  ctx.fillStyle = grad
  ctx.fill()
}

async function tick () {
  try {
    const res = await fetch('/api/snapshot')
    if (!res.ok) { setStatus('warn', `http ${res.status}`); return }
    const payload = await res.json()
    render(payload)
  } catch (err) {
    setStatus('err', 'offline')
  }
  renderChart()
}

tick()
setInterval(tick, REFRESH_MS)

// ── fleet ──────────────────────────────────────────────────────────
async function refreshFleet () {
  try {
    const res = await fetch('/api/fleet')
    const data = await res.json()
    renderFleet(data.config || [], data.state || [])
  } catch {}
}
function renderFleet (config, state) {
  const card = document.querySelector('.ctx-card.fleet')
  const list = $('fleet-list')
  const summary = $('fleet-summary')
  if (!list) return
  if (config.length === 0) {
    // Hide entirely when empty — operator can add via Controls > "+ Add nodes"
    if (card) card.style.display = 'none'
    return
  }
  if (card) card.style.display = 'block'
  $('fleet-empty').style.display = 'none'
  let healthy = 0
  list.innerHTML = ''
  for (const node of state) {
    const ok = !node.error && node.status
    if (ok) healthy++
    const row = document.createElement('div')
    row.className = 'fleet-row'
    let detail = '—'
    if (node.error) detail = `<span class="fleet-err">${escapeHtml(node.error.slice(0, 40))}</span>`
    else if (node.status?.kind === 'bitcoind') {
      const s = node.status
      detail = `${FMT.format(s.height)}/${FMT.format(s.headers)} ${s.synced ? '✓ tip' : `(${FMT.format(s.behind)} behind)`}`
    }
    row.innerHTML = `
      <div class="fleet-row-head">
        <span class="dot ${ok ? 'ok' : 'err'}"></span>
        <span class="fleet-name">${escapeHtml(node.name)}</span>
        <span class="fleet-type">${node.type}</span>
      </div>
      <div class="fleet-row-detail">${detail}</div>
    `
    list.appendChild(row)
  }
  summary.textContent = `${healthy}/${config.length} healthy`
}
refreshFleet()
setInterval(refreshFleet, 30_000)

// ── audit ──────────────────────────────────────────────────────────
async function refreshAudit () {
  try {
    const res = await fetch('/api/audit')
    const data = await res.json()
    renderAudit(data.findings || [])
  } catch {}
}
function renderAudit (findings) {
  const card = $('audit-card')
  const summary = $('audit-summary')
  const list = $('audit-list')
  if (!card) return
  if (findings.length === 0) {
    card.style.display = 'none'
    return
  }
  card.style.display = 'block'
  const crit = findings.filter(f => f.level === 'critical').length
  const warn = findings.filter(f => f.level === 'warn').length
  summary.textContent = `${findings.length} finding${findings.length === 1 ? '' : 's'}`
  list.innerHTML = findings.map(f => `
    <li class="audit-item ${f.level}">
      <div class="audit-title">${escapeHtml(f.title)}</div>
      <div class="audit-detail">${escapeHtml(f.detail)}</div>
      <div class="audit-fix"><strong>Fix:</strong> ${escapeHtml(f.fix)}</div>
    </li>
  `).join('')
}
refreshAudit()
setInterval(refreshAudit, 5 * 60_000)  // audit isn't time-sensitive; every 5 min is plenty


// ── history modal ──────────────────────────────────────────────────
let historyRangeMs = 24 * 60 * 60 * 1000  // default 24h
async function openHistory () {
  $('history-modal').style.display = 'block'
  await renderHistoryCharts()
}
async function renderHistoryCharts () {
  try {
    const res = await fetch(`/api/history/persistent?window=${historyRangeMs}`)
    const data = await res.json()
    const series = data.series || []
    drawHistChart('hist-bpm',    series.map(s => [s.t, s.blocksPerMin]))
    drawHistChart('hist-mbpm',   series.map(s => [s.t, s.mbPerMin]))
    drawHistChart('hist-disk',   series.map(s => [s.t, s.diskUsed ? s.diskUsed / 1e9 : null]))
    drawHistChart('hist-peers',  series.map(s => [s.t, s.peers]))
    drawHistChart('hist-cpu',    series.map(s => [s.t, s.pcpu]))
    drawHistChart('hist-height', series.map(s => [s.t, s.height]))
  } catch {}
}
function drawHistChart (canvasId, points) {
  const canvas = $(canvasId)
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  canvas.width = rect.width * 2
  canvas.height = rect.height * 2
  const ctx = canvas.getContext('2d')
  ctx.scale(2, 2)
  const W = rect.width, H = rect.height
  ctx.clearRect(0, 0, W, H)

  const valid = points.filter(p => p[1] != null && Number.isFinite(p[1]))
  if (valid.length < 2) {
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--text-faint').trim()
    ctx.font = '11px ui-monospace, monospace'
    ctx.fillText('not enough data yet', 8, H/2)
    return
  }
  const ts = valid.map(p => p[0])
  const vs = valid.map(p => p[1])
  const tMin = Math.min(...ts), tMax = Math.max(...ts)
  const vMin = Math.min(...vs), vMax = Math.max(...vs)
  const vRange = (vMax - vMin) || 1

  const css = getComputedStyle(document.documentElement)
  const accent = css.getPropertyValue('--accent').trim() || '#5ee5a7'
  const text = css.getPropertyValue('--text-faint').trim() || '#888'

  // Axis labels (min/max)
  ctx.fillStyle = text
  ctx.font = '10px ui-monospace, monospace'
  ctx.textAlign = 'right'
  ctx.fillText(formatTickValue(vMax, canvasId), W - 4, 12)
  ctx.fillText(formatTickValue(vMin, canvasId), W - 4, H - 4)

  // Gradient fill
  const grad = ctx.createLinearGradient(0, 0, 0, H)
  grad.addColorStop(0, accent + '55')
  grad.addColorStop(1, 'transparent')

  // Line
  ctx.beginPath()
  valid.forEach((p, i) => {
    const x = ((p[0] - tMin) / (tMax - tMin || 1)) * (W - 50)
    const y = H - ((p[1] - vMin) / vRange) * (H - 16) - 4
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.strokeStyle = accent
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.lineTo(W - 50, H); ctx.lineTo(0, H); ctx.closePath()
  ctx.fillStyle = grad
  ctx.fill()
}
function formatTickValue (v, canvasId) {
  if (canvasId === 'hist-height') return Math.round(v).toLocaleString()
  if (canvasId === 'hist-peers')  return Math.round(v).toString()
  if (v >= 1000) return Math.round(v).toLocaleString()
  return v.toFixed(v < 10 ? 1 : 0)
}

// Sparkline strip is the entry point — clickable, opens modal
const sparkStrip = $('spark-strip')
if (sparkStrip) sparkStrip.addEventListener('click', openHistory)

$('history-close').addEventListener('click', () => { $('history-modal').style.display = 'none' })
$('history-modal').addEventListener('click', (e) => {
  if (e.target.classList.contains('modal-backdrop')) $('history-modal').style.display = 'none'
  if (e.target.dataset?.range) {
    historyRangeMs = parseInt(e.target.dataset.range, 10)
    document.querySelectorAll('#history-modal [data-range]').forEach(b => b.classList.remove('unlocked'))
    e.target.classList.add('unlocked')
    renderHistoryCharts()
  }
})

const fleetModal = $('fleet-modal')
const fleetEdit = $('fleet-edit')
const fleetClose = $('fleet-close')
const fleetJson = $('fleet-json')
const fleetSave = $('fleet-save')
const fleetPrefill = $('fleet-prefill')
const fleetResult = $('fleet-result')

async function openFleetModal () {
  try {
    const res = await fetch('/api/fleet')
    const data = await res.json()
    fleetJson.value = JSON.stringify(data.config || [], null, 2)
  } catch { fleetJson.value = '[]' }
  fleetModal.style.display = 'block'
}
fleetEdit.addEventListener('click', openFleetModal)
const btnFleet = $('btn-fleet')
if (btnFleet) btnFleet.addEventListener('click', openFleetModal)
fleetClose.addEventListener('click', () => { fleetModal.style.display = 'none' })
fleetModal.addEventListener('click', (e) => {
  if (e.target.classList.contains('modal-backdrop')) fleetModal.style.display = 'none'
})
fleetPrefill.addEventListener('click', () => {
  let cur
  try { cur = JSON.parse(fleetJson.value || '[]') } catch { cur = [] }
  cur.push({ type: 'bitcoind', name: 'my-other-node', rpcUrl: 'http://10.0.0.5:8332/', rpcAuth: 'user:password' })
  fleetJson.value = JSON.stringify(cur, null, 2)
})
fleetSave.addEventListener('click', async () => {
  if (!opSecret) { fleetResult.textContent = 'Unlock with operator secret first.'; fleetResult.className = 'form-result err'; return }
  let parsed
  try { parsed = JSON.parse(fleetJson.value || '[]') } catch (err) {
    fleetResult.textContent = `Invalid JSON: ${err.message}`
    fleetResult.className = 'form-result err'
    return
  }
  fleetResult.textContent = 'Saving…'
  fleetResult.className = 'form-result info'
  try {
    const res = await fetch('/api/fleet', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${opSecret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed)
    })
    const data = await res.json()
    fleetResult.textContent = data.ok ? '✓ Saved. Polling now…' : (data.message || 'Failed')
    fleetResult.className = `form-result ${data.ok ? 'ok' : 'err'}`
    if (data.ok) setTimeout(refreshFleet, 1500)
  } catch (err) {
    fleetResult.textContent = `Network error: ${err.message}`
    fleetResult.className = 'form-result err'
  }
})

// ── theme toggle ────────────────────────────────────────────────────
const themeBtn = $('theme-toggle')
function applyTheme (t) {
  document.documentElement.setAttribute('data-theme', t)
  themeBtn.textContent = t === 'light' ? '☀' : '☾'
  localStorage.setItem('theme', t)
}
applyTheme(localStorage.getItem('theme') || 'dark')
themeBtn.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark'
  applyTheme(cur === 'dark' ? 'light' : 'dark')
})

// ── live log via SSE ────────────────────────────────────────────────
const MAX_LOG_LINES = 500
const logPane = $('log-pane')
const logCount = $('log-count')
let logTotal = 0

function classifyLine (line) {
  if (/Misbehaving|BAN/.test(line)) return 'log-warn'
  if (/\[error\]|ERROR|Error:/i.test(line)) return 'log-err'
  if (/UpdateTip/.test(line)) return 'log-tip'
  if (/New outbound peer|New inbound peer|disconnect/i.test(line)) return 'log-peer'
  return 'log-info'
}

function shouldShow (line, filter) {
  if (filter === 'all') return true
  if (filter === 'tip') return /UpdateTip/.test(line)
  if (filter === 'warn') {
    const cls = classifyLine(line)
    return cls === 'log-warn' || cls === 'log-err'
  }
  return true
}

function appendLogLine (line) {
  const filter = $('log-filter').value
  const cls = classifyLine(line)

  // Live height extraction — UpdateTip lines arrive faster than the 10s poll,
  // so push the new height into the hero/KPIs immediately. The next full tick
  // will reconcile with authoritative RPC data.
  if (cls === 'log-tip') liveHeightFromLog(line)

  if (!shouldShow(line, filter)) return
  const div = document.createElement('div')
  div.className = `log-line ${cls}`
  div.textContent = line
  logPane.appendChild(div)
  while (logPane.children.length > MAX_LOG_LINES) logPane.firstChild.remove()
  if ($('log-autoscroll').checked) logPane.scrollTop = logPane.scrollHeight
  logTotal++
  logCount.textContent = logTotal
}

function liveHeightFromLog (line) {
  const m = line.match(/height=(\d+)/)
  if (!m) return
  const newHeight = parseInt(m[1], 10)
  // Parse the chain date too while we're here (date='YYYY-MM-DD HH:MM:SS')
  const d = line.match(/date='(\d{4}-\d{2}-\d{2})/)
  const chainDate = d ? d[1] : null

  // Update DOM optimistically. Be conservative — only bump if newer than what's shown.
  const heightEl = $('hs0-v')   // hero "Height" value slot (in syncing mode)
  if (heightEl) {
    const cur = parseInt(heightEl.textContent.replace(/,/g, ''), 10)
    if (!cur || newHeight > cur) {
      heightEl.textContent = FMT.format(newHeight)
      heightEl.classList.add('pulse')
      setTimeout(() => heightEl.classList.remove('pulse'), 800)
    }
  }
  // Also update behind count and hero pct
  const headersEl = $('hs1-v')
  if (headersEl) {
    const headers = parseInt(headersEl.textContent.replace(/,/g, ''), 10)
    if (headers > 0) {
      const behind = Math.max(0, headers - newHeight)
      const behindEl = $('hs2-v')
      if (behindEl) behindEl.textContent = FMT.format(behind)
      const pct = (newHeight / headers) * 100
      const pctEl = $('hero-pct')
      if (pctEl && !isNaN(pct)) pctEl.textContent = pct.toFixed(2)
      const fill = $('hero-fill')
      if (fill) fill.style.width = `${pct}%`
    }
  }
  if (chainDate) {
    const dateEl = $('hs4-v')   // hs4-v is CHAIN DATE in the 7-slot syncing layout
    if (dateEl) dateEl.textContent = chainDate
  }
}

$('log-filter').addEventListener('change', async () => {
  logPane.innerHTML = ''
  const res = await fetch('/api/log/recent?n=500')
  const { lines } = await res.json()
  for (const l of lines) appendLogLine(l)
})

$('log-clear').addEventListener('click', () => {
  logPane.innerHTML = ''
  logTotal = 0
  logCount.textContent = '0'
})

function startLogStream () {
  const evt = new EventSource('/api/log/stream')
  evt.onmessage = (e) => {
    try { appendLogLine(JSON.parse(e.data)) } catch {}
  }
}
startLogStream()

// ── controls (actions) ────────────────────────────────────────────────
let opSecret = localStorage.getItem('opSecret') || ''
const authBtn = $('auth-unlock')
const btnStop = $('btn-stop')
const btnStart = $('btn-start')
const ctlResult = $('ctl-result')

function updateAuthUi () {
  if (opSecret) {
    authBtn.textContent = '🔓 unlocked'
    authBtn.classList.add('unlocked')
  } else {
    authBtn.textContent = '🔒 locked'
    authBtn.classList.remove('unlocked')
  }
  // Defer to state-aware logic — needs current snapshot, will fire on next tick
}
updateAuthUi()

authBtn.addEventListener('click', () => {
  if (opSecret) {
    if (confirm('Forget operator secret?')) {
      opSecret = ''
      localStorage.removeItem('opSecret')
      updateAuthUi()
    }
    return
  }
  const s = prompt('Paste operator secret (printed by the server on startup, also at ~/.bsv-node-dashboard/secret):')
  if (s) {
    opSecret = s.trim()
    localStorage.setItem('opSecret', opSecret)
    updateAuthUi()
  }
})

async function callAction (name, body = null) {
  ctlResult.textContent = `Calling /api/action/${name}…`
  ctlResult.className = 'control-result info'
  try {
    const res = await fetch(`/api/action/${name}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${opSecret}`,
        'Content-Type': 'application/json'
      },
      body: body ? JSON.stringify(body) : undefined
    })
    const data = await res.json()
    ctlResult.textContent = data.message || (data.ok ? 'OK' : 'Failed')
    ctlResult.className = `control-result ${data.ok ? 'ok' : 'err'}`
  } catch (err) {
    ctlResult.textContent = `Network error: ${err.message}`
    ctlResult.className = 'control-result err'
  }
}

btnStop.addEventListener('click', () => {
  if (!confirm('Send graceful stop to bitcoind? It will flush UTXO cache (~30-90s) and exit.')) return
  callAction('stop')
})
btnStart.addEventListener('click', () => {
  if (!confirm('Start bitcoind with -daemon?')) return
  callAction('start')
})

// ── notifier modal ────────────────────────────────────────────────────
const notifierBtn = $('btn-notifier')
const notifierModal = $('notifier-modal')
const notifierClose = $('notifier-close')

notifierBtn.addEventListener('click', async () => {
  // Load current config for pre-fill (without unmasked tokens — user must re-enter)
  try {
    const res = await fetch('/api/notifier')
    const cfg = await res.json()
    // We can't pre-fill tokens (server masks them) but show placeholder if present
    $('nf-webhook').placeholder  = cfg.webhookUrl  ? `current: ${cfg.webhookUrl}` : 'https://example.com/hook'
    $('nf-tg-token').placeholder = cfg.telegram?.botToken ? `current: ${cfg.telegram.botToken}` : '123456:ABC…'
    $('nf-tg-chat').value = cfg.telegram?.chatId || ''
    $('nf-e-tip').checked  = cfg.enabled?.tip_reached !== false
    $('nf-e-mode').checked = !!cfg.enabled?.mode_changed
    $('nf-e-disk').checked = cfg.enabled?.disk_critical !== false
    $('nf-e-down').checked = cfg.enabled?.bitcoind_down !== false
    $('nf-e-up').checked   = cfg.enabled?.bitcoind_up !== false
  } catch {}
  notifierModal.style.display = 'block'
})
notifierClose.addEventListener('click', () => { notifierModal.style.display = 'none' })

$('nf-save').addEventListener('click', async () => {
  const payload = {
    enabled: {
      tip_reached:   $('nf-e-tip').checked,
      mode_changed:  $('nf-e-mode').checked,
      disk_critical: $('nf-e-disk').checked,
      bitcoind_down: $('nf-e-down').checked,
      bitcoind_up:   $('nf-e-up').checked
    }
  }
  const webhook = $('nf-webhook').value.trim()
  const tgToken = $('nf-tg-token').value.trim()
  const tgChat = $('nf-tg-chat').value.trim()
  if (webhook) payload.webhookUrl = webhook
  if (tgToken || tgChat) payload.telegram = {}
  if (tgToken) payload.telegram.botToken = tgToken
  if (tgChat)  payload.telegram.chatId = tgChat

  const resultEl = $('nf-result')
  resultEl.textContent = 'Saving…'
  resultEl.className = 'form-result info'
  try {
    const res = await fetch('/api/notifier', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${opSecret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const data = await res.json()
    resultEl.textContent = data.ok ? '✓ Saved.' : (data.message || 'Failed')
    resultEl.className = `form-result ${data.ok ? 'ok' : 'err'}`
    // Clear tokens from inputs after successful save (don't keep in DOM)
    if (data.ok) {
      $('nf-webhook').value = ''
      $('nf-tg-token').value = ''
    }
  } catch (err) {
    resultEl.textContent = `Network error: ${err.message}`
    resultEl.className = 'form-result err'
  }
})

$('nf-test').addEventListener('click', async () => {
  const resultEl = $('nf-result')
  resultEl.textContent = 'Sending…'
  resultEl.className = 'form-result info'
  try {
    const res = await fetch('/api/notifier/test', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${opSecret}` }
    })
    const data = await res.json()
    resultEl.textContent = data.ok ? '✓ Test fired — check your destinations.' : (data.message || 'Failed')
    resultEl.className = `form-result ${data.ok ? 'ok' : 'err'}`
  } catch (err) {
    resultEl.textContent = `Network error: ${err.message}`
    resultEl.className = 'form-result err'
  }
})
