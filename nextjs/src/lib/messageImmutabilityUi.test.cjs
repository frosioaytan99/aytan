const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

test('conversation UI does not offer or submit post-send message edits', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'pages', 'conversation.tsx'), 'utf8')

  assert.doesNotMatch(source, /saveMessageEdit|editingId|editDraft|messageAction\(['"]edit['"]|✎ Modifier/)
  assert.doesNotMatch(
    source,
    /\.from\(['"]messages['"]\)\.update\(\s*\{\s*(?:body|subject|attachment_path|attachment_type)\s*:/,
  )
})

test('conversation UI keeps the recipient read-receipt update', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'pages', 'conversation.tsx'), 'utf8')
  assert.match(source, /\.from\(['"]messages['"]\)\.update\(\{is_read:true\}\)/)
})
