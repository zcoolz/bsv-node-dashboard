// Operator secret — generated on first launch, persisted next to the dashboard config.
// Required for /api/action/* endpoints (mutating ops). Reads remain public on localhost.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomBytes } from 'node:crypto'

const SECRET_DIR  = process.env.DASHBOARD_HOME || join(homedir(), '.bsv-node-dashboard')
const SECRET_PATH = join(SECRET_DIR, 'secret')

export function loadOrCreateSecret () {
  if (process.env.DASHBOARD_SECRET) return process.env.DASHBOARD_SECRET
  mkdirSync(SECRET_DIR, { recursive: true })
  if (existsSync(SECRET_PATH)) {
    return readFileSync(SECRET_PATH, 'utf8').trim()
  }
  const secret = randomBytes(24).toString('base64url')
  writeFileSync(SECRET_PATH, secret + '\n', { mode: 0o600 })
  return secret
}

// Pulls the supplied token from either the `Authorization: Bearer <t>` header
// or a `?auth=<t>` query param. Constant-time compare against the operator secret.
export function checkAuth (req, url, secret) {
  const provided =
    (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim()
    || url.searchParams.get('auth')
    || ''
  if (!provided) return false
  if (provided.length !== secret.length) return false
  let ok = 0
  for (let i = 0; i < secret.length; i++) ok |= provided.charCodeAt(i) ^ secret.charCodeAt(i)
  return ok === 0
}
