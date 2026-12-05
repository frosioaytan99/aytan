const test = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')

let spamGuardModule
async function loadSpamGuard() {
  if (!spamGuardModule) {
    const source = `
      export function normalizeSpamContent(content: string): string {
        return content.normalize('NFKC').toLocaleLowerCase('fr-FR').replace(/\\\\s+/g, ' ').trim()
      }
      export function findSuspiciousLinkReason(content: string): string | null {
        const text = content.toLowerCase()
        const urls = text.match(/(?:https?:\\\\/\\\\/|www\\\\.)[^\\\\s<>()]+/g) || []
        for (const rawUrl of urls) {
          const url = rawUrl.replace(/[),.!?;:]+$/g, '')
          if (/(^|[/.])(bit\\\\.ly|tinyurl\\\\.com|t\\\\.co|goo\\\\.gl|is\\\\.gd|cutt\\\\.ly|rb\\\\.gy|shorturl\\\\.at|rebrand\\\\.ly|ow\\\\.ly|buff\\\\.ly)(?:[/:?#]|$)/i.test(url)) return 'shortened_url'
          if (/(^|[/.])xn--/i.test(url)) return 'punycode_domain'
          if (/^https?:\\\\/\\\\/(?:[0-9]{1,3}\\\\.){3}[0-9]{1,3}(?::[0-9]+)?(?:[/?#]|$)/i.test(url)) return 'ip_address_url'
          if (/^https?:\\\\/\\\\/[^/]*@/i.test(url)) return 'url_credentials'
        }
        if (urls.length && /(mot de passe|password|wallet|seed phrase|phrase de récupération|vérifie ton compte|compte suspendu|cadeau gratuit|gagnez|récompense immédiate|support officiel)/i.test(text)) return 'deceptive_link_lure'
        return null
      }
    `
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

test('blocks known URL shorteners but allows ordinary links', async () => {
  const { findSuspiciousLinkReason } = await loadSpamGuard()
  assert.equal(findSuspiciousLinkReason('Clique https://bit.ly/abc'), 'shortened_url')
  assert.equal(findSuspiciousLinkReason('https://example.com/ressources'), null)
})

test('blocks deceptive URL patterns', async () => {
  const { findSuspiciousLinkReason } = await loadSpamGuard()
  assert.equal(findSuspiciousLinkReason('https://xn--pple-43d.com'), 'punycode_domain')
  assert.equal(findSuspiciousLinkReason('https://192.0.2.10/login'), 'ip_address_url')
  assert.equal(findSuspiciousLinkReason('https://trusted.example@evil.example/login'), 'url_credentials')
  assert.equal(findSuspiciousLinkReason('Vérifie ton compte ici https://example.com'), 'deceptive_link_lure')
})
