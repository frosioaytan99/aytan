const test = require('node:test')
const assert = require('node:assert/strict')
const { parsePerchanceImageMessage } = require('./perchanceBridge.js')

test('accepts a valid Perchance image message and preserves the explicit auto-send flag', () => {
  const imageDataUrl = `data:image/png;base64,${Buffer.from('tiny-image').toString('base64')}`
  assert.deepEqual(parsePerchanceImageMessage({ type: 'weshbien2:perchance-image', imageDataUrl, autoSend: true }), {
    imageDataUrl,
    autoSend: true,
  })
})

test('rejects messages that do not use the Perchance bridge event type', () => {
  assert.equal(parsePerchanceImageMessage({ type: 'other', imageDataUrl: 'data:image/png;base64,YQ==' }), null)
})

test('rejects non-image and malformed data URLs', () => {
  assert.equal(parsePerchanceImageMessage({ type: 'weshbien2:perchance-image', imageDataUrl: 'https://example.com/image.png' }), null)
  assert.equal(parsePerchanceImageMessage({ type: 'weshbien2:perchance-image', imageDataUrl: 'data:text/plain;base64,YQ==' }), null)
  assert.equal(parsePerchanceImageMessage({ type: 'weshbien2:perchance-image', imageDataUrl: 'data:image/png;base64,YQ' }), null)
})

test('rejects images larger than 8 MiB', () => {
  const imageDataUrl = `data:image/png;base64,${Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64')}`
  assert.equal(parsePerchanceImageMessage({ type: 'weshbien2:perchance-image', imageDataUrl }), null)
})
