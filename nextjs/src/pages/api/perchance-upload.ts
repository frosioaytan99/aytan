import type { NextApiRequest, NextApiResponse } from 'next'
import { createHash, timingSafeEqual } from 'crypto'
import imageModerationHandler from './image-moderation'

export const config = {
  api: { bodyParser: { sizeLimit: '12mb' } },
}

function secretMatches(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  const sharedSecret = process.env.PERCHANCE_SECRET || ''
  const transferToken = process.env.PERCHANCE_TRANSFER_TOKEN || ''
  if (!sharedSecret || !transferToken) {
    return res.status(503).json({ error: 'perchance_upload_not_configured' })
  }

  const authorization = typeof req.headers.authorization === 'string'
    ? req.headers.authorization
    : ''
  const bearerSecret = authorization.startsWith('Bearer ')
    ? authorization.slice(7).trim()
    : ''
  const headerSecret = typeof req.headers['x-perchance-secret'] === 'string'
    ? req.headers['x-perchance-secret'].trim()
    : ''
  const bodySecret = typeof req.body?.secret === 'string' ? req.body.secret : ''
  const providedSecret = bearerSecret || headerSecret || bodySecret

  if (!providedSecret || !secretMatches(providedSecret, sharedSecret)) {
    return res.status(401).json({ error: 'invalid_perchance_secret' })
  }

  const image = typeof req.body?.image === 'string'
    ? req.body.image
    : typeof req.body?.image_base64 === 'string'
      ? req.body.image_base64
      : ''
  const recipientId = typeof req.body?.recipient_id === 'string'
    ? req.body.recipient_id.trim()
    : ''

  if (!image.startsWith('data:image/')) {
    return res.status(400).json({ error: 'invalid_image' })
  }
  if (!recipientId) {
    return res.status(400).json({ error: 'recipient_required' })
  }

  // Delegate to the existing moderation pipeline. The transfer token identifies
  // the approved adult account; the moderation endpoint still enforces the
  // age/access gate, friendship and block checks, rate limits, and AI moderation.
  req.headers.authorization = 'Bearer ' + transferToken
  req.body = {
    image,
    purpose: 'private_message',
    recipient_id: recipientId,
    source: 'perchance',
  }

  return imageModerationHandler(req, res)
}
