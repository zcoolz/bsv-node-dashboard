# bsv-node-dashboard — Operator Handbook

A real-time, single-page dashboard for operators running a BSV `bitcoind` node. Sync state, hardware, peers, mempool, and live log in one view. Built by node operators, for node operators, after one of us spent a month staring at a broken IBD on Windows/WSL2.

This handbook covers everything: install, configure, every feature, every endpoint, every gotcha.

---

## Why this exists

The first time we synced a BSV node from scratch on Windows + WSL2, it took us five weeks. Not because BSV is slow — but because the datadir was on `/mnt/c/`, which routes every disk read/write through the WSL2 9p translation layer. NVMe underneath, single-digit MB/s on top.

Nobody had a dashboard to surface this. We diagnosed it by hand. After we fixed it, the same node hit chain tip in days.

This dashboard is what we wished we'd had. Real numbers in front of you, audit checks for common Windows/WSL2 traps, alerts that fire on your phone when things go wrong, controls that don't let you do something destructive while bitcoind is mid-flush.

---

## What it shows

**Hero (mode-adaptive)** — sync % becomes block height when you hit tip. Different visual state for SYNCING / NEAR TIP / AT TIP. Big numbers up top because that's what you check first.

**KPI strip** — blocks/min, MB/min, peers, mempool size, bitcoind CPU, disk used. The six numbers that matter at a glance.

**Sparkline** — last-hour blocks/min trend.

**Recent blocks** — last 10 blocks. Click any row → block inspector with full header (hash, time, size, txs, version, difficulty, merkle root, bits, nonce, previous hash).

**Fleet** — multiple bitcoind instances polled every 30s. Empty by default. Add other nodes via the Controls card.

**Peers table** — every peer with country (via GeoIP), user-agent, height, latency, bytes recv/sent. Sortable by height.

**Resources** — CPU, RAM, disk, mempool as live bar gauges. Disk growth rate (GB/day) below.

**System** — bitcoind version, hostname, distro, CPU model, system uptime, PID.

**Alerts** — disk filling, sync stalled, peers low, RPC down, prune lag, headers ahead/behind network median (fork detection).

**Audit** — common config mistakes that hurt performance (datadir on /mnt/c, no rpcworkqueue, low dbcache, no prune, memory overcommit). Hides when there's nothing to flag.

**Controls** — auth-gated Stop/Start bitcoind buttons. State-aware: Start is disabled until previous Stop has fully flushed.

**Live log** — bitcoind.log streamed via SSE, color-coded (UpdateTip=green, peer events=blue, warnings=yellow, errors=red). Filter dropdown for UpdateTip-only or warnings-only. The height in the hero updates *instantly* from log lines, between the 10s ticks.

---

## Install

```bash
git clone <repo>
cd bsv-node-dashboard
node server.js                    # or: bun server.js
```

Open <http://localhost:7777>.

**Requirements:** Node.js 18+ (or Bun), Linux or WSL2 (uses `/proc`), `bitcoind` with RPC enabled.

The server has **zero npm dependencies**. Single binary territory — `bun build --compile` produces a standalone executable.

---

## How it finds your node

Auto-detection in order:

1. `--datadir=<path>` CLI arg
2. `BITCOIND_DATADIR` env var
3. Inspect any running `bitcoind` process command line (parses `-datadir=` from `ps`)
4. Fall back to `~/.bitcoin`

RPC creds (`rpcuser`, `rpcpassword`, `rpcport`) are read from `<datadir>/bitcoin.conf`.

Examples:
```bash
node server.js --datadir=/mnt/bsv-data/bitcoin
node server.js --datadir=/var/lib/bitcoin --port=8000 --bind=0.0.0.0
BITCOIND_DATADIR=/var/lib/bitcoin node server.js
```

---

## File layout

Persistent state lives in `~/.bsv-node-dashboard/`:

| File | Contents |
|---|---|
| `secret` | Operator secret token (auto-generated, mode 0o600). Required for any mutating action. |
| `history.json` | Rolling 7-day downsampled stats (height, peers, disk, etc.). Flushed every 5 min. |
| `notifier.json` | Telegram + webhook config. Tokens stored here, never sent to the dashboard frontend in plaintext. |
| `fleet.json` | Array of additional bitcoind instances to poll. |
| `geoip.json` | `{ "enabled": true }` — set to false to disable GeoIP lookups. |
| `geoip-cache.json` | Cached country/city lookups (7-day TTL). |
| `bitcoind-path` | Cached path to the bitcoind binary — captured while it's running so Start works after it exits. |

You can edit these directly when the server is stopped. The server writes them back atomically.

---

## Feature walkthrough

### Sync state hero

Adapts by mode:

**SYNCING** (default):
- `94.58 %` huge in the upper-left
- Hero stats: HEIGHT · HEADERS · BEHIND · BLOCKS/MIN · CHAIN DATE · ETA · ERA

**NEAR TIP** (≤10 blocks behind):
- Same layout but the STATUS slot shows "NEAR TIP" in green

**AT TIP** (caught up):
- Block height becomes the hero number, "◆" replaces "%"
- Hero stats pivot to: STATUS=AT TIP · LAST BLOCK age · CHAIN DATE · PEERS · MEMPOOL · NETWORK HEIGHT · BLOCKS/MIN

The `◆` pulses gently when at tip. Visual feedback that you've crossed the finish line.

### Live log → instant hero updates

Bitcoind logs an `UpdateTip` line every time a new block is added. The dashboard streams the log via SSE and parses each `UpdateTip` to update the hero's HEIGHT, BEHIND, sync %, and CHAIN DATE *immediately* — not waiting for the 10-second poll. The height number flashes green briefly on each new block.

### Block inspector

Click any row in Recent Blocks → modal showing:
- Height, hash, time, size, transactions
- Version, difficulty, merkle root, bits, nonce
- Previous block hash (fetched on demand)

### Fleet (multi-node)

Click "edit" on the Fleet card → JSON editor. Add other bitcoind instances:
```json
[
  { "type": "bitcoind", "name": "my-node-2", "rpcUrl": "http://10.0.0.5:8332/", "rpcAuth": "user:pass" }
]
```

Each entry is polled every 30s. The card shows status, height/headers, behind count.

### Peers with GeoIP

Each peer's IP is looked up via [ip-api.com](https://ip-api.com) (free, batch endpoint, 7-day cache). Country code shows in the peer table, full city+country in the tooltip.

To disable (privacy):
```json
// ~/.bsv-node-dashboard/geoip.json
{ "enabled": false }
```

### Audit

Surfaces five common operator mistakes:

| Code | Severity | Catches |
|---|---|---|
| `datadir_9p` | critical | Datadir on `/mnt/c/...` — the WSL2 9p trap |
| `rpcworkqueue_default` | warn | No `rpcworkqueue` set (default 16 is too low for active dashboards) |
| `dbcache_low` | info | `dbcache` < half of recommended for hardware |
| `no_prune` | warn | No `prune=` on a sub-2TB disk |
| `memory_overcommit` | critical | `dbcache + maxmempool` > total RAM |

The Audit card hides when there are zero findings. A clean operator will never see it.

### Controls (auth-gated)

Click 🔒 → paste operator secret (printed at server boot, also at `~/.bsv-node-dashboard/secret`).

Buttons are state-aware:
- `bitcoind state: running` → Stop enabled, Start disabled
- `bitcoind state: shutting-down` → both disabled
- `bitcoind state: stopped` → Start enabled, Stop disabled
- `bitcoind state: starting` → both disabled

You **cannot** start a new bitcoind while the previous one is still flushing — by design.

### Notifications

🔔 → enter Telegram bot token + chat ID and/or webhook URL. Per-event toggles for: tip reached, mode change, disk critical (≥90%), bitcoind down, bitcoind up.

Click "Send Test" before saving to verify delivery.

Tokens are saved to `notifier.json` (mode 0o600). The dashboard frontend gets masked versions of them via `/api/notifier`; only the server has the full token.

### Live log

Streams `bitcoind.log` via SSE with a 500-line ring buffer on the server. Filters:
- **all** — every line
- **UpdateTip only** — block arrivals
- **warnings & errors** — only level=warn or level=err

Auto-scroll toggle. Clear button wipes the visible buffer (doesn't affect the log file).

---

## API reference

### Public (no auth)

| Method | Path | Returns |
|---|---|---|
| GET | `/healthz` | `{ ok, lastError }` |
| GET | `/api/snapshot` | `{ snapshot, alerts }` — latest full state |
| GET | `/api/history` | In-memory rolling buffer (last ~2h at 10s) |
| GET | `/api/history/persistent?window=<ms>` | 7-day persisted series |
| GET | `/api/alerts` | Just the alerts |
| GET | `/api/audit` | Audit findings |
| GET | `/api/fleet` | Fleet config + state (no secrets) |
| GET | `/api/notifier` | Notifier config (masked tokens) |
| GET | `/api/block/:hash` | Full header for a single block |
| GET | `/api/log/recent?n=100` | Last N log lines from the ring buffer |
| GET | `/api/log/stream` | SSE — pushes new log lines as they arrive |

### Authenticated (Bearer or `?auth=<secret>`)

| Method | Path | Action |
|---|---|---|
| POST | `/api/action/stop` | `bitcoin-cli stop` (graceful) |
| POST | `/api/action/start` | Spawn `bitcoind -daemon` |
| POST | `/api/action/disconnect` | `disconnectnode` (body: `{addr}`) |
| POST | `/api/notifier` | Update notifier config |
| POST | `/api/notifier/test` | Fire a test notification |
| POST | `/api/fleet` | Replace fleet config |

Example:
```bash
curl -X POST -H 'Authorization: Bearer <secret>' http://127.0.0.1:7777/api/action/stop
```

---

## Security

**Default bind is 127.0.0.1** — no remote access out of the box. Override with `--bind=0.0.0.0` or `DASHBOARD_BIND` if you understand the implications.

**Reads are unauthenticated.** They expose your sync state, peer addresses, system info. Don't expose to the public internet unless you've put it behind a reverse proxy.

**Writes (actions) require the operator secret.** Constant-time compare. The secret is generated at first boot, printed once, stored at `~/.bsv-node-dashboard/secret` with mode 0o600.

If you want remote access:
1. Set `--bind=0.0.0.0`
2. Put HTTPS + a reverse proxy in front (Caddy, nginx, Cloudflare Tunnel)
3. Optionally add basic auth at the proxy layer for the read endpoints too

---

## Troubleshooting

### "request rejected because http work queue depth exceeded" in bitcoind.log

Bitcoind's default RPC queue is only 16. Anything firing concurrent RPCs (this dashboard, scripts, monitoring) can overflow it.

**Fix:** add to `bitcoin.conf`:
```
rpcworkqueue=128
rpcthreads=16
```
Then restart bitcoind. The Audit card will catch this automatically.

### Hero shows "0.00%" briefly

Race between the 10s tick and a transient RPC error. The frontend guards against `null` chain data — if you see 0.00% sustained, check `/healthz` for the last error.

### Sync feels stuck

Don't trust blocks/min during the late-2022 / late-2024 high-tx eras. Watch **MB/min** instead — that's the honest speedometer. A 3 GB block taking 60s to validate looks like "0 blocks/min" for a full window but it's real progress.

### Dashboard shows "offline" with red dot

The frontend caught an error rendering the snapshot. Open browser devtools → Console. The Playwright debug script (`dash-trace.mjs` in the dev folder) wraps each render function in try/catch and logs which one threw.

### bitcoind crashed and Start button is disabled

Check the disk — if `/proc/<pid>/io` shows growing write_bytes but bitcoind appears stopped, it's still flushing. Wait for `[shutoff] Shutdown: done` in the log before clicking Start. The state machine enforces this automatically.

### "datadir is on /mnt/c" audit finding

Move your datadir to a VHDX mounted as native ext4 inside WSL2 — the 9p translation layer caps random I/O severely. That single change is what took our node from single-digit MB/s to tip-in-days.

---

## CLI flags & env vars

| Flag | Env | Default |
|---|---|---|
| `--datadir=<path>` | `BITCOIND_DATADIR` | auto-detect → `~/.bitcoin` |
| `--port=<n>` | `DASHBOARD_PORT` | `7777` |
| `--bind=<host>` | `DASHBOARD_BIND` | `127.0.0.1` |
| (n/a) | `DASHBOARD_HOME` | `~/.bsv-node-dashboard` |
| (n/a) | `DASHBOARD_SECRET` | random (persisted to `secret` file) |

---

## Architecture

```
bsv-node-dashboard/
├── server.js              # HTTP server + tick loop + SSE
├── lib/
│   ├── config.js          # datadir/RPC auto-detect
│   ├── rpc.js             # bitcoind JSON-RPC client (Connection: close)
│   ├── proc.js            # /proc, df, ps readers
│   ├── collector.js       # one tick = full snapshot
│   ├── history.js         # in-memory rolling buffer
│   ├── persistent-history.js # 7-day JSON ring on disk
│   ├── alerts.js          # threshold-based alerts + fork detection
│   ├── audit.js           # operator-config hygiene checks
│   ├── auth.js            # operator-secret + constant-time compare
│   ├── actions.js         # stop/start/disconnect handlers
│   ├── notifier.js        # webhook + Telegram + state-transition detection
│   ├── fleet.js           # multi-node periodic polling
│   ├── geoip.js           # ip-api.com batch lookup + cache
│   └── logtail.js         # bitcoind.log tail with ring buffer + SSE feed
└── public/
    ├── index.html         # single-page UI
    ├── app.js             # poll + render + SSE
    └── style.css          # dark + light themes
```

**Tick interval:** 10s. The collector pulls a full snapshot via 4 cheap RPC calls (`getblockchaininfo`, `getmempoolinfo`, `getnetworkinfo`, `getpeerinfo`) + reads `/proc/<pid>/io` + `df` + `ps`. Recent blocks (10 × `getblockheader`) refresh on a separate 60s timer to avoid bursting the RPC queue.

**Frontend:** vanilla JS, no framework, no build step. Edit `public/app.js` and reload.

---

## For AI agents integrating with this dashboard

If you're a Claude (or any agent) and you want to read the operator's node state:

```bash
curl -s http://127.0.0.1:7777/api/snapshot
```

For state-changing operations, ask the operator for the secret. Don't ever attempt actions silently. The `/api/audit` endpoint is great for "is this operator's setup healthy?" without needing auth.

To push notifications through the operator's existing Telegram channel without re-asking for credentials, send to the dashboard's `/api/notifier/test` (auth required) or `/api/action/*` endpoints.

---

## Roadmap

Planned but not yet built:
- SQLite-backed history (survives crashes; current is JSON file flushed every 5 min)
- Block validation timing chart (per-block CPU)
- Mempool fee histogram visualization (data is collected; just needs chart UI)
- macOS / native Windows support (currently Linux/WSL2 only due to `/proc` reads)
- Single-binary distribution via `bun build --compile`
- Optional anonymous telemetry endpoint for "compare your node to the network"
- One-click VHDX migration wizard

---

## License

MIT.

---

*Built in May 2026 by node operators who got tired of staring at silent IBD logs.*
