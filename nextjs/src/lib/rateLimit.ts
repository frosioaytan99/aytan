type RateLimitRpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: boolean | null; error: unknown }>
}

/**
 * Returns true when the request is allowed, false when limited, and null
 * when the database check failed. Callers must fail closed on null.
 */
export async function consumeApiRateLimit(
  client: RateLimitRpcClient,
  bucket: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean | null> {
  const { data, error } = await client.rpc('consume_api_rate_limit', {
    p_bucket: bucket,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  })
  if (error || typeof data !== 'boolean') return null
  return data
}
