/**
 * Normalize text before fingerprinting so case and whitespace changes do not
 * bypass duplicate-submission protection.
 */
export function normalizeSpamContent(content: string): string {
  return content.normalize('NFKC').toLocaleLowerCase('fr-FR').replace(/\s+/g, ' ').trim()
}
