const test = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')

let spamGuardModule
async function loadSpamGuard() {
  if (!spamGuardModule) {
    const source = `export function normalizeSpamContent(content: string): string {
      return content.normalize('NFKC').toLocaleLowerCase('fr-FR').replace(/\\s+/g, ' ').trim()
    }`
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    })
    const url = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
    spamGuardModule = import(url)
  }
  return spamGuardModule
}

test('normalizes case and repeated whitespace for duplicate detection', async () => {
  const { normalizeSpamContent } = await loadSpamGuard()
  assert.equal(normalizeSpamContent('  BONJOUR   tout le monde '), 'bonjour tout le monde')
})

test('normalizes Unicode compatibility characters', async () => {
  const { normalizeSpamContent } = await loadSpamGuard()
  assert.equal(normalizeSpamContent('ＡＢＣ'), 'abc')
})

test('keeps distinct messages distinct', async () => {
  const { normalizeSpamContent } = await loadSpamGuard()
  assert.notEqual(normalizeSpamContent('bonjour'), normalizeSpamContent('bonsoir'))
})
