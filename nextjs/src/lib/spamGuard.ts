/**
 * A moderation check is made immediately before publication. Two identical
 * checks in the recent window are tolerated; the next identical attempt is
 * treated as repeated submission spam.
 */
export function shouldBlockRepeatedSubmission(recentMatches: number, toleratedMatches = 2): boolean {
  return Number.isInteger(recentMatches)
    && Number.isInteger(toleratedMatches)
    && recentMatches >= toleratedMatches
    && toleratedMatches >= 0
}
