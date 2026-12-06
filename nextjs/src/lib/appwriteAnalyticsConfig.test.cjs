const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

let configModule
async function loadConfig() {
  if (!configModule) {
    const source = fs.readFileSync(path.join(__dirname, 'appwriteAnalyticsConfig.ts'), 'utf8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    })
    configModule = import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
  }
  return configModule
}

test('uses the exact Appwrite endpoint, project and analytics property', async () => {
  const { APPWRITE_ANALYTICS_CONFIG } = await loadConfig()
  assert.deepEqual(APPWRITE_ANALYTICS_CONFIG, {
    endpoint: 'https://fra.cloud.appwrite.io/v1',
    projectId: '6b0c4a2f00140c4381aa',
    propertyId: '6b1476c5e7677150a8ab',
  })
})

test('allows only the app events and keeps their names in snake_case', async () => {
  const { APPWRITE_ANALYTICS_EVENTS, isAppwriteAnalyticsEvent } = await loadConfig()
  assert.ok(APPWRITE_ANALYTICS_EVENTS.length >= 5)
  for (const event of APPWRITE_ANALYTICS_EVENTS) {
    assert.match(event, /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/)
    assert.equal(isAppwriteAnalyticsEvent(event), true)
  }
  assert.equal(isAppwriteAnalyticsEvent('signupCompleted'), false)
  assert.equal(isAppwriteAnalyticsEvent('user@email.com'), false)
})
