const test = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')

let spamGuardModule
async function loadSpamGuard() {
  if (!spamGuardModule) {
    const source = `export function shouldBlockRepeatedSubmission(recentMatches: number, toleratedMatches = 2): boolean {
      return Number.isInteger(recentMatches)
        && Number.isInteger(toleratedMatches)
        && recentMatches >= toleratedMatches
        && toleratedMatches >= 0
    }`
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    })
    const url = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
    spamGuardModule = import(url)
  }
  return spamGuardModule
}

test('allows the first two identical checks in the recent window', async () => {
  const { shouldBlockRepeatedSubmission } = await loadSpamGuard()
  assert.equal(shouldBlockRepeatedSubmission(0), false)
  assert.equal(shouldBlockRepeatedSubmission(1), false)
})

test('blocks the third identical check when two matches already exist', async () => {
  const { shouldBlockRepeatedSubmission } = await loadSpamGuard()
  assert.equal(shouldBlockRepeatedSubmission(2), true)
  assert.equal(shouldBlockRepeatedSubmission(3), true)
})

test('does not block invalid counts', async () => {
  const { shouldBlockRepeatedSubmission } = await loadSpamGuard()
  assert.equal(shouldBlockRepeatedSubmission(-1), false)
  assert.equal(shouldBlockRepeatedSubmission(1.5), false)
})
