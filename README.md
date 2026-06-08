# bsv-node-dashboard

**A real-time, single-page dashboard for operators running a BSV `bitcoind` node** — sync, hardware, peers, mempool, alerts, and a live log in one glance, refreshed every few seconds.

![license](https://img.shields.io/badge/license-MIT-black) ![node](https://img.shields.io/badge/node-%E2%89%A518-orange) ![deps](https://img.shields.io/badge/deps-zero-brightgreen)

![dashboard](screenshot.png)

Most BSV operators today are tailing `debug.log` and running `bitcoin-cli getblockchaininfo` by hand. This is the dashboard you wish you'd had during your first IBD.

## Why this exists
The first time we synced a BSV node from scratch on Windows + WSL2, it took **five weeks** — not because BSV is slow, but because the datadir sat on `/mnt/c/`, routing every read/write through the WSL2 9p layer (NVMe underneath, single-digit MB/s on top). Nobody had a dashboard to surface that. After we fixed it, the same node hit tip in days. This is what we wished we'd had: real numbers in front of you, audit checks for the common Windows/WSL2 traps, phone alerts, and controls that won't let you do something destructive mid-flush.

## What it shows
- **Sync hero** — mode-adaptive (SYNCING → NEAR TIP → AT TIP): height, headers, behind, blocks/min, chain date, ETA, era.
- **KPI strip + sparkline** — the six numbers that matter, plus a last-hour blocks/min trend.
- **Recent blocks** — last 10; click any row for a full block inspector (header, merkle root, bits, nonce…).
- **Peers** — full table with country (GeoIP), user-agent, height, latency, bytes recv/sent.
- **Resources & system** — CPU/RAM/disk/mempool gauges, disk growth rate (GB/day), bitcoind version/uptime/PID.
- **Alerts** — disk filling, sync stalled, peers low, RPC down, prune lag, header fork detection.
- **Audit** — flags common config mistakes that hurt performance (datadir on `/mnt/c`, low `dbcache`, no `prune`, memory overcommit…). Hides when there's nothing to flag.
- **Controls** — auth-gated Stop/Start bitcoind, state-aware (won't start while the last instance is still flushing).
- **Live log** — `bitcoind.log` streamed over SSE, color-coded and filterable; the hero height updates *instantly* from `UpdateTip` lines.

## Requirements
- **Node.js 18+** (or [Bun](https://bun.sh/))
- **Linux or WSL2** (uses `/proc`, `df`, `ps`)
- `bitcoind` running locally with RPC enabled
- **Zero npm dependencies.**

## Install & run
```bash
git clone https://github.com/zcoolz/bsv-node-dashboard.git
cd bsv-node-dashboard
node server.js          # or: bun server.js
```
Then open <http://localhost:7777>.

The server **auto-detects** your node, in order: `--datadir=<path>` → `BITCOIND_DATADIR` → the running `bitcoind` process command line → `~/.bitcoin`. RPC credentials are read from `<datadir>/bitcoin.conf` (`rpcuser`, `rpcpassword`, `rpcport`).
```bash
node server.js --datadir=/data/bitcoin
node server.js --datadir=/data/bitcoin --port=8000 --bind=0.0.0.0
```

## Security
- **Binds to `127.0.0.1` by default** — not reachable from the network out of the box.
- **Reads are unauthenticated** (sync state, peers, system info) — don't expose to the public internet without a reverse proxy.
- **Writes (Stop/Start, notifier, fleet) require an operator secret** — auto-generated at first boot, printed once, stored at `~/.bsv-node-dashboard/secret` (mode `0600`), constant-time compared.

## Full reference
Every feature, endpoint, environment variable, and gotcha → **[HANDBOOK.md](./HANDBOOK.md)**.

## License
MIT.
