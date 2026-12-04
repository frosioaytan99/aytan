const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

let accountAccessModule
async function loadAccountAccess() {
  if (!accountAccessModule) {
    const source = fs.readFileSync(path.join(__dirname, 'accountAccess.ts'), 'utf8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    })
    accountAccessModule = import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
  }
  return accountAccessModule
}

function mockClient(result) {
  const calls = []
  return {
    calls,
    from(table) {
      calls.push(['from', table])
      return { select(columns) {
        calls.push(['select', columns])
        return { eq(column, value) {
          calls.push(['eq', column, value])
          return { maybeSingle: async () => result }
        } }
      } }
    },
  }
}

test('marks an account active when no suspension record exists', async () => {
  const { getAccountStatus } = await loadAccountAccess()
  const client = mockClient({ data: null, error: null })
  assert.equal(await getAccountStatus(client, 'user-1'), 'active')
  assert.deepEqual(client.calls, [['from', 'account_suspensions'], ['select', 'user_id'], ['eq', 'user_id', 'user-1']])
})

test('marks an account suspended when a suspension record exists', async () => {
  const { getAccountStatus } = await loadAccountAccess()
  assert.equal(await getAccountStatus(mockClient({ data: { user_id: 'user-1' }, error: null }), 'user-1'), 'suspended')
})

test('fails closed when the suspension lookup returns an error or throws', async () => {
  const { getAccountStatus } = await loadAccountAccess()
  assert.equal(await getAccountStatus(mockClient({ data: null, error: new Error('db') }), 'user-1'), 'unavailable')
  assert.equal(await getAccountStatus({ from() { throw new Error('network') } }, 'user-1'), 'unavailable')
})
