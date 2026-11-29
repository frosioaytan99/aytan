const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

let rateLimitModule
async function loadRateLimit() {
  if (!rateLimitModule) {
    const source = fs.readFileSync(path.join(__dirname, 'rateLimit.ts'), 'utf8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    })
    const url = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
    rateLimitModule = import(url)
  }
  return rateLimitModule
}

test('allows a request and forwards the exact rate-limit arguments', async () => {
  const { consumeApiRateLimit } = await loadRateLimit()
  const calls = []
  const client = { rpc: async (...args) => { calls.push(args); return { data: true, error: null } } }

  assert.equal(await consumeApiRateLimit(client, 'assistant:user-1', 20, 60), true)
  assert.deepEqual(calls, [[
    'consume_api_rate_limit',
    { p_bucket: 'assistant:user-1', p_limit: 20, p_window_seconds: 60 },
  ]])
})

test('returns false when the rate limit is reached', async () => {
  const { consumeApiRateLimit } = await loadRateLimit()
  const client = { rpc: async () => ({ data: false, error: null }) }
  assert.equal(await consumeApiRateLimit(client, 'assistant:user-1', 20, 60), false)
})

test('fails closed when the database returns an error or invalid data', async () => {
  const { consumeApiRateLimit } = await loadRateLimit()
  assert.equal(await consumeApiRateLimit({ rpc: async () => ({ data: null, error: new Error('db') }) }, 'assistant:user-1', 20, 60), null)
  assert.equal(await consumeApiRateLimit({ rpc: async () => ({ data: 'true', error: null }) }, 'assistant:user-1', 20, 60), null)
})

test('fails closed when the database request throws', async () => {
  const { consumeApiRateLimit } = await loadRateLimit()
  const client = { rpc: async () => { throw new Error('network') } }
  assert.equal(await consumeApiRateLimit(client, 'assistant:user-1', 20, 60), null)
})
