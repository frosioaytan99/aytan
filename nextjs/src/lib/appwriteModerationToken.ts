import { createHash, createHmac, timingSafeEqual } from 'crypto'

function contentHash(content: string) {
  return createHash('sha256').update(content.trim()).digest('hex')
}
export function createAppwriteModerationToken(secret: string, userId: string, content: string): string {
  const payload = Buffer.from(JSON.stringify({ userId, contentHash: contentHash(content), expiresAt: Date.now() + 60_000 })).toString('base64url')
  const signature = createHmac('sha256', secret).update(payload).digest('base64url')
  return payload + '.' + signature
}
export function verifyAppwriteModerationToken(secret: string, token: unknown, userId: string, content: string): boolean {
  if (typeof token !== 'string' || token.length > 2048) return false
  const parts = token.split('.')
  if (parts.length !== 2) return false
  const [payload, signature] = parts
  const expected = createHmac('sha256', secret).update(payload).digest()
  let supplied: Buffer
  try { supplied = Buffer.from(signature, 'base64url') } catch { return false }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return false
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return data?.userId === userId && data?.contentHash === contentHash(content) && Number.isFinite(data?.expiresAt) && data.expiresAt > Date.now()
  } catch {
    return false
  }
}
