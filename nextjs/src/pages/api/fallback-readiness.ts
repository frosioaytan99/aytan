import type { NextApiRequest, NextApiResponse } from 'next'

type ProviderCheck = {
  configured: boolean
  reachable: boolean
}

type ReadinessResponse = {
  supabase: {
    auth: ProviderCheck
    databaseApi: ProviderCheck
    ready: boolean
  }
  appwrite: {
    databaseApi: ProviderCheck
    ready: boolean
  }
  failoverEnabled: false
}

const REQUEST_TIMEOUT_MS = 4500

function cleanBaseUrl(value: string) {
  return value.trim().replace(/\/+$/, '').replace(/\/(rest|auth)\/v1$/i, '')
}

async function probe(url: string, headers: Record<string, string> = {}): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    // 4xx still proves that the service answered; 5xx indicates an unhealthy service.
    return response.status < 500
  } catch {
    return false
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ReadinessResponse | { error: string }>,
) {
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  res.setHeader('X-Content-Type-Options', 'nosniff')

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  const supabaseBase = process.env.NEXT_PUBLIC_SUPABASE_URL
    ? cleanBaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)
    : ''
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''

  const appwriteEndpoint = process.env.APPWRITE_ENDPOINT
    ? cleanBaseUrl(process.env.APPWRITE_ENDPOINT)
    : ''
  const appwriteProjectId = process.env.APPWRITE_PROJECT_ID || ''
  const appwriteDatabaseId = process.env.APPWRITE_DATABASE_ID || ''
  const appwriteApiKey = process.env.APPWRITE_API_KEY || ''

  const supabaseConfigured = Boolean(supabaseBase && supabaseAnonKey)
  const appwriteConfigured = Boolean(
    appwriteEndpoint && appwriteProjectId && appwriteDatabaseId && appwriteApiKey,
  )

  const [supabaseAuthReachable, supabaseDataReachable, appwriteReachable] =
    await Promise.all([
      supabaseConfigured
        ? probe(`${supabaseBase}/auth/v1/health`, { apikey: supabaseAnonKey })
        : Promise.resolve(false),
      supabaseConfigured
        ? probe(`${supabaseBase}/rest/v1/`, { apikey: supabaseAnonKey })
        : Promise.resolve(false),
      appwriteConfigured
        ? probe(
            `${appwriteEndpoint}/tablesdb/${encodeURIComponent(appwriteDatabaseId)}/tables?queries[]=%7B%22method%22%3A%22limit%22%2C%22values%22%3A%5B1%5D%7D`,
            {
              'X-Appwrite-Project': appwriteProjectId,
              'X-Appwrite-Key': appwriteApiKey,
            },
          )
        : Promise.resolve(false),
    ])

  const result: ReadinessResponse = {
    supabase: {
      auth: { configured: supabaseConfigured, reachable: supabaseAuthReachable },
      databaseApi: { configured: supabaseConfigured, reachable: supabaseDataReachable },
      ready: supabaseConfigured && supabaseAuthReachable && supabaseDataReachable,
    },
    appwrite: {
      databaseApi: { configured: appwriteConfigured, reachable: appwriteReachable },
      ready: appwriteConfigured && appwriteReachable,
    },
    // This endpoint is diagnostic only. It must never trigger a provider switch.
    failoverEnabled: false,
  }

  return res.status(200).json(result)
}
