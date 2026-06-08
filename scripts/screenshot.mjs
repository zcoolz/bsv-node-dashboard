// Screenshots the dashboard. Uses domcontentloaded since the SSE stream
// prevents networkidle from ever firing.
import { chromium } from 'playwright'

const url  = process.argv[2] || 'http://localhost:7777'
const out  = process.argv[3] || 'shot.png'
const wait = parseInt(process.argv.find(a => a.startsWith('--wait='))?.split('=')[1] || '5000')
const theme = process.argv.find(a => a.startsWith('--theme='))?.split('=')[1] || 'dark'
const full = process.argv.includes('--full')

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } })
await page.goto(url, { waitUntil: 'domcontentloaded' })
// set theme via localStorage before paint races finish
await page.evaluate((t) => {
  localStorage.setItem('theme', t)
  document.documentElement.setAttribute('data-theme', t)
}, theme)
await page.waitForTimeout(wait)
await page.screenshot({ path: out, fullPage: full })
await browser.close()
console.log(`Screenshot saved: ${out}`)
