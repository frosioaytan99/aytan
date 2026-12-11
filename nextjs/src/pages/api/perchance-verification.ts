import type { NextApiRequest, NextApiResponse } from 'next'

export default function handler(_req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Allow', 'GET, POST')
  return res.status(410).json({
    error: 'adult_space_removed',
    message: 'L’espace 18+ et ses vérifications ont été retirés de Weshbien2.'
  })
}
