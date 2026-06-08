// Auto-detect bitcoind datadir + RPC creds.
// Strategy (in order):
//   1. --datadir=<path> CLI arg
//   2. BITCOIND_DATADIR env var
//   3. Inspect running bitcoind process command line
//   4. Default to ~/.bitcoin

import { execSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

function detectFromProcess () {
  try {
    const out = execSync('ps -eo args 2>/dev/null', { encoding: 'utf8' })
    const m = out.match(/bitcoind\s+(?:[^\n]*\s)?-datadir=(\S+)/)
    if (m) return m[1]
  } catch {}
  return null
}

function parseConfArg (key) {
  const flag = `--${key}=`
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith(flag)) return arg.slice(flag.length)
  }
  return null
}

export function resolveDatadir () {
  return parseConfArg('datadir')
    || process.env.BITCOIND_DATADIR
    || detectFromProcess()
    || join(homedir(), '.bitcoin')
}

export function loadBitcoinConf (datadir) {
  const confPath = join(datadir, 'bitcoin.conf')
  const conf = { rpcuser: null, rpcpassword: null, rpcport: 8332, rpchost: '127.0.0.1' }
  if (!existsSync(confPath)) return { ...conf, confPath, exists: false }
  const text = readFileSync(confPath, 'utf8')
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 0) continue
    const key = trimmed.slice(0, eq).trim().toLowerCase()
    const val = trimmed.slice(eq + 1).trim()
    if (key === 'rpcuser') conf.rpcuser = val
    else if (key === 'rpcpassword') conf.rpcpassword = val
    else if (key === 'rpcport') conf.rpcport = parseInt(val, 10) || 8332
    else if (key === 'rpcbind' || key === 'rpcconnect') conf.rpchost = val
  }
  return { ...conf, confPath, exists: true }
}

export function dashboardPort () {
  const arg = parseConfArg('port')
  if (arg) return parseInt(arg, 10)
  if (process.env.DASHBOARD_PORT) return parseInt(process.env.DASHBOARD_PORT, 10)
  return 7777
}

export function dashboardHost () {
  const arg = parseConfArg('bind')
  return arg || process.env.DASHBOARD_BIND || '127.0.0.1'
}
