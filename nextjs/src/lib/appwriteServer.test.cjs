const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

let modulePromise
async function loadModule() {
  if (!modulePromise) {
    const source = fs.readFileSync(path.join(__dirname, 'appwriteServer.ts'), 'utf8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    })
    modulePromise = import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
  }
  return modulePromise
}

test('builds the official Appwrite SSR cookie name and request header', async () => {
  const { getAppwriteSessionCookieName, appwriteCookieHeader } = await loadModule()
  assert.equal(getAppwriteSessionCookieName('project-123'), 'a_session_project-123')
  assert.equal(appwriteCookieHeader('project-123', '0123456789abcdef0123456789abcdef'), 'a_session_project-123=0123456789abcdef0123456789abcdef')
})

test('serializes an HttpOnly, SameSite Strict cookie with Secure in production', async () => {
  const { serializeAppwriteSessionCookie } = await loadModule()
  const expire = new Date(Date.now() + 60_000).toISOString()
  const cookie = serializeAppwriteSessionCookie('a_session_project', '0123456789abcdef0123456789abcdef', expire, true)
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /SameSite=Strict/)
  assert.match(cookie, /Secure/)
  assert.match(cookie, /Path=\//)
  assert.match(cookie, /Max-Age=/)
})

test('rejects malformed or expired session cookie values', async () => {
  const { serializeAppwriteSessionCookie } = await loadModule()
  assert.throws(() => serializeAppwriteSessionCookie('a_session_project', 'bad', new Date(Date.now() + 60_000).toISOString(), true))
  assert.throws(() => serializeAppwriteSessionCookie('a_session_project', '0123456789abcdef0123456789abcdef', 'not-a-date', true))
  assert.throws(() => serializeAppwriteSessionCookie('a_session_project', '0123456789abcdef0123456789abcdef', new Date(Date.now() - 60_000).toISOString(), true))
})

test('only accepts requests whose Origin host matches the request host', async () => {
  const { isSameOriginRequest } = await loadModule()
  assert.equal(isSameOriginRequest({ headers: { origin: 'https://weshbien2.example', host: 'weshbien2.example' } }), true)
  assert.equal(isSameOriginRequest({ headers: { origin: 'https://attacker.example', host: 'weshbien2.example' } }), false)
  assert.equal(isSameOriginRequest({ headers: { host: 'weshbien2.example' } }), false)
})

test('validates email and password without exposing credential content', async () => {
  const { isValidAppwriteLoginBody } = await loadModule()
  assert.equal(isValidAppwriteLoginBody({ email: 'user@example.com', password: 'a-secure-password' }), true)
  assert.equal(isValidAppwriteLoginBody({ email: 'not-an-email', password: 'a-secure-password' }), false)
  assert.equal(isValidAppwriteLoginBody({ email: 'user@example.com', password: 'short' }), false)
  assert.equal(isValidAppwriteLoginBody(null), false)
})
