// System-level stats (Linux/WSL).
// Reads: /proc/PID/io, /proc/PID/stat, /proc/meminfo, df, ps.

import { execSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'

export function findBitcoindPid () {
  // Match the bitcoind binary executing with -datadir flag.
  // Excludes false positives like `bash tail -f bitcoind.log`.
  try {
    const out = execSync("pgrep -f '/bitcoind[[:space:]].*-datadir=' 2>/dev/null || true", { encoding: 'utf8' })
    const pid = parseInt(out.trim().split(/\s+/)[0], 10)
    return Number.isFinite(pid) ? pid : null
  } catch { return null }
}

export function readBitcoindIo (pid) {
  if (!pid || !existsSync(`/proc/${pid}/io`)) return null
  try {
    const text = readFileSync(`/proc/${pid}/io`, 'utf8')
    const get = (k) => {
      const m = text.match(new RegExp(`^${k}:\\s*(\\d+)`, 'm'))
      return m ? parseInt(m[1], 10) : null
    }
    return {
      rchar: get('rchar'),
      wchar: get('wchar'),
      read_bytes: get('read_bytes'),
      write_bytes: get('write_bytes')
    }
  } catch { return null }
}

export function readBitcoindProcess (pid) {
  if (!pid) return null
  try {
    const out = execSync(`ps -p ${pid} -o pid=,pcpu=,pmem=,rss=,etime=,stat= 2>/dev/null || true`, { encoding: 'utf8' }).trim()
    if (!out) return null
    const parts = out.split(/\s+/).filter(Boolean)
    return {
      pid: parseInt(parts[0], 10),
      pcpu: parseFloat(parts[1]),
      pmem: parseFloat(parts[2]),
      rssKb: parseInt(parts[3], 10),
      etime: parts[4],
      stat: parts[5]
    }
  } catch { return null }
}

export function readSystemMemory () {
  try {
    const text = readFileSync('/proc/meminfo', 'utf8')
    const get = (k) => {
      const m = text.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'))
      return m ? parseInt(m[1], 10) : null
    }
    const totalKb = get('MemTotal')
    const freeKb = get('MemFree')
    const availKb = get('MemAvailable')
    const buffersKb = get('Buffers')
    const cachedKb = get('Cached')
    return {
      totalMb: totalKb ? Math.round(totalKb / 1024) : null,
      freeMb: freeKb ? Math.round(freeKb / 1024) : null,
      availableMb: availKb ? Math.round(availKb / 1024) : null,
      cacheMb: ((buffersKb || 0) + (cachedKb || 0)) / 1024
    }
  } catch { return null }
}

export function readDiskUsage (path) {
  try {
    const out = execSync(`df -B1 "${path}" 2>/dev/null | tail -1`, { encoding: 'utf8' }).trim()
    if (!out) return null
    const parts = out.split(/\s+/).filter(Boolean)
    return {
      device: parts[0],
      totalBytes: parseInt(parts[1], 10),
      usedBytes: parseInt(parts[2], 10),
      freeBytes: parseInt(parts[3], 10),
      percentUsed: parseInt(parts[4], 10),
      mount: parts[5]
    }
  } catch { return null }
}

export function readSystemLoad () {
  try {
    const text = readFileSync('/proc/loadavg', 'utf8').trim().split(/\s+/)
    return {
      load1: parseFloat(text[0]),
      load5: parseFloat(text[1]),
      load15: parseFloat(text[2])
    }
  } catch { return null }
}

export function readCpuCount () {
  try {
    const text = readFileSync('/proc/cpuinfo', 'utf8')
    return (text.match(/^processor\s*:/gm) || []).length
  } catch { return null }
}

export function readSystemInfo () {
  const info = {}
  try {
    const v = readFileSync('/proc/version', 'utf8').trim()
    info.kernel = v
    info.wsl = /microsoft/i.test(v)
  } catch {}
  try {
    const os = readFileSync('/etc/os-release', 'utf8')
    const pretty = os.match(/^PRETTY_NAME="(.+)"$/m)
    info.distro = pretty ? pretty[1] : null
  } catch {}
  try { info.hostname = execSync('hostname 2>/dev/null', { encoding: 'utf8' }).trim() } catch {}
  try { info.arch = execSync('uname -m 2>/dev/null', { encoding: 'utf8' }).trim() } catch {}
  try {
    const up = readFileSync('/proc/uptime', 'utf8').trim().split(/\s+/)
    info.systemUptimeSec = parseFloat(up[0])
  } catch {}
  return info
}

// Parses CPU model name from /proc/cpuinfo (first processor entry).
export function readCpuModel () {
  try {
    const text = readFileSync('/proc/cpuinfo', 'utf8')
    const m = text.match(/^model name\s*:\s*(.+)$/m)
    return m ? m[1].trim() : null
  } catch { return null }
}
