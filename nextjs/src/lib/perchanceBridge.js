'use strict'

const MAX_PERCHANCE_IMAGE_BYTES = 8 * 1024 * 1024
const IMAGE_DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/

function parsePerchanceImageMessage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !['weshbien2:perchance-image', 'image'].includes(value.type)) {
    return null
  }

  const imageDataUrl = typeof value.imageDataUrl === 'string' ? value.imageDataUrl : ''
  const match = IMAGE_DATA_URL_RE.exec(imageDataUrl)
  if (!match || match[2].length % 4 !== 0) return null

  const padding = match[2].endsWith('==') ? 2 : match[2].endsWith('=') ? 1 : 0
  const imageBytes = (match[2].length / 4) * 3 - padding
  if (imageBytes <= 0 || imageBytes > MAX_PERCHANCE_IMAGE_BYTES) return null

  return { imageDataUrl, autoSend: value.autoSend === true }
}

module.exports = { parsePerchanceImageMessage }
