/**
 * Normalize text before fingerprinting so case and whitespace changes do not
 * bypass duplicate-submission protection.
 */
export function normalizeSpamContent(content: string): string {
  return content.normalize('NFKC').toLocaleLowerCase('fr-FR').replace(/\s+/g, ' ').trim()
}

/**
 * Block high-risk URL patterns without rejecting ordinary legitimate links.
 * The database trigger mirrors these checks so direct Data API writes cannot
 * bypass the most important protections.
 */
export function findSuspiciousLinkReason(content: string): string | null {
  const text = content.toLowerCase()
  const urls = text.match(/(?:https?:\/\/|www\.)[^\s<>()]+/g) || []

  for (const rawUrl of urls) {
    const url = rawUrl.replace(/[),.!?;:]+$/g, '')
    if (/(^|[/.])(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|rb\.gy|shorturl\.at|rebrand\.ly|ow\.ly|buff\.ly)(?:[/:?#]|$)/i.test(url)) return 'shortened_url'
    if (/(^|[/.])xn--/i.test(url)) return 'punycode_domain'
    if (/^https?:\/\/(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?(?:[/?#]|$)/i.test(url)) return 'ip_address_url'
    if (/^https?:\/\/[^/]*@/i.test(url)) return 'url_credentials'
  }

  if (urls.length && /(mot de passe|password|wallet|seed phrase|phrase de récupération|vérifie ton compte|compte suspendu|cadeau gratuit|gagnez|récompense immédiate|support officiel)/i.test(text)) {
    return 'deceptive_link_lure'
  }
  return null
}
