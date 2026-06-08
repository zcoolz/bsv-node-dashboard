// Notification engine — tracks state transitions and fires webhooks/Telegram.
// Config lives at ~/.bsv-node-dashboard/notifier.json:
//   { "webhookUrl": "https://...", "telegram": { "botToken": "...", "chatId": "..." }, "enabled": {...} }

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME = process.env.DASHBOARD_HOME || join(homedir(), '.bsv-node-dashboard')
const CFG  = join(HOME, 'notifier.json')

const DEFAULT = {
  webhookUrl: null,
  telegram: { botToken: null, chatId: null },
  enabled: {
    tip_reached: true,
    mode_changed: false,
    disk_critical: true,
    bitcoind_down: true,
    bitcoind_up: true
  }
}

const DISK_CRITICAL_PCT = 90

export class Notifier {
  constructor () {
    mkdirSync(HOME, { recursive: true })
    this.config = this.loadConfig()
    // Track last-seen state to detect transitions
    this.last = { mode: null, bitcoindState: null, diskAlerted: false }
  }

  loadConfig () {
    if (!existsSync(CFG)) {
      writeFileSync(CFG, JSON.stringify(DEFAULT, null, 2), { mode: 0o600 })
      return { ...DEFAULT }
    }
    try {
      const cfg = JSON.parse(readFileSync(CFG, 'utf8'))
      // Merge with defaults so missing keys don't crash
      return { ...DEFAULT, ...cfg, enabled: { ...DEFAULT.enabled, ...(cfg.enabled || {}) }, telegram: { ...DEFAULT.telegram, ...(cfg.telegram || {}) } }
    } catch {
      return { ...DEFAULT }
    }
  }

  saveConfig (next) {
    this.config = { ...this.config, ...next, enabled: { ...this.config.enabled, ...(next.enabled || {}) }, telegram: { ...this.config.telegram, ...(next.telegram || {}) } }
    writeFileSync(CFG, JSON.stringify(this.config, null, 2), { mode: 0o600 })
    return this.config
  }

  // Public, sanitized for the dashboard UI (no full tokens leaked)
  publicConfig () {
    const c = this.config
    return {
      webhookUrl: c.webhookUrl ? maskMiddle(c.webhookUrl) : null,
      telegram: {
        botToken: c.telegram?.botToken ? maskMiddle(c.telegram.botToken) : null,
        chatId:   c.telegram?.chatId || null
      },
      enabled: { ...c.enabled }
    }
  }

  // Process a snapshot — detect state transitions, fire notifications.
  observe (snapshot) {
    const mode = snapshot.mode
    const state = snapshot.bitcoindState
    const diskPct = snapshot.disk?.percentUsed

    // Tip reached (one-shot per transition)
    if (this.config.enabled.tip_reached && this.last.mode && this.last.mode !== 'caught-up' && mode === 'caught-up') {
      this.fire('tip_reached', `🎯 BSV node has reached the chain tip!\n\nHeight: ${snapshot.chain.blocks.toLocaleString()}\nDuration: ${snapshot.bitcoind?.etime || '?'}`)
    }
    // Mode changed (optional)
    if (this.config.enabled.mode_changed && this.last.mode && this.last.mode !== mode) {
      this.fire('mode_changed', `Node mode: ${this.last.mode} → ${mode}`)
    }
    // Bitcoind down / up
    if (this.config.enabled.bitcoind_down && this.last.bitcoindState === 'running' && state !== 'running') {
      this.fire('bitcoind_down', `⚠️ bitcoind stopped responding (state: ${state})`)
    }
    if (this.config.enabled.bitcoind_up && this.last.bitcoindState && this.last.bitcoindState !== 'running' && state === 'running') {
      this.fire('bitcoind_up', `✓ bitcoind is back online`)
    }
    // Disk critical (debounced: fire once until disk drops)
    if (this.config.enabled.disk_critical && diskPct >= DISK_CRITICAL_PCT && !this.last.diskAlerted) {
      this.fire('disk_critical', `🔥 Datadir disk at ${diskPct}% — bitcoind will crash if it fills.`)
      this.last.diskAlerted = true
    } else if (diskPct < DISK_CRITICAL_PCT - 5 && this.last.diskAlerted) {
      this.last.diskAlerted = false
    }

    this.last.mode = mode
    this.last.bitcoindState = state
  }

  async fire (event, message) {
    const stamp = new Date().toISOString()
    console.log(`[notifier] ${event}: ${message.slice(0, 80)}`)
    const tasks = []
    if (this.config.webhookUrl) tasks.push(this.sendWebhook(event, message, stamp))
    if (this.config.telegram?.botToken && this.config.telegram?.chatId) tasks.push(this.sendTelegram(message))
    await Promise.all(tasks).catch(() => {})
  }

  async sendWebhook (event, message, stamp) {
    try {
      await fetch(this.config.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, message, ts: stamp })
      })
    } catch (err) {
      console.error('[notifier] webhook error:', err.message)
    }
  }

  async sendTelegram (message) {
    const { botToken, chatId } = this.config.telegram
    try {
      const url = `https://api.telegram.org/bot${botToken}/sendMessage`
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: message })
      })
    } catch (err) {
      console.error('[notifier] telegram error:', err.message)
    }
  }

  // Manual test endpoint — sends a "test" notification through configured channels
  async test () {
    return this.fire('test', `✓ Test notification from bsv-node-dashboard at ${new Date().toLocaleString()}`)
  }
}

function maskMiddle (s) {
  if (!s) return null
  if (s.length <= 12) return '****'
  return s.slice(0, 6) + '…' + s.slice(-4)
}
