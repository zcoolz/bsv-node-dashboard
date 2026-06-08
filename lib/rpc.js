// Tiny JSON-RPC client for bitcoind.

export class RpcClient {
  constructor ({ rpchost, rpcport, rpcuser, rpcpassword }) {
    this.url = `http://${rpchost}:${rpcport}/`
    this.auth = 'Basic ' + Buffer.from(`${rpcuser}:${rpcpassword}`).toString('base64')
  }

  async call (method, params = []) {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': this.auth,
        'Connection': 'close'             // don't keep-alive — avoids socket pile-up
      },
      body: JSON.stringify({ jsonrpc: '1.0', id: 'bsv-dash', method, params })
    })
    const body = await res.json().catch(() => ({ error: { message: 'invalid JSON from RPC' } }))
    if (body.error) throw new Error(`RPC ${method}: ${body.error.message || body.error}`)
    return body.result
  }

  // Concurrent batch — runs each RPC in parallel, returns name → result or {__error}.
  async batch (jobs) {
    const entries = await Promise.all(
      Object.entries(jobs).map(async ([name, [method, params]]) => {
        try { return [name, await this.call(method, params)] }
        catch (err) { return [name, { __error: err.message }] }
      })
    )
    return Object.fromEntries(entries)
  }
}
