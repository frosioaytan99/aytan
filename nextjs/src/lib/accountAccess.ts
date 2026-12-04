import type { SupabaseClient } from '@supabase/supabase-js'

export type AccountStatus = 'active' | 'suspended' | 'unavailable'

/**
 * Check suspension through the privileged server-side client.
 * Callers must fail closed when the status cannot be verified.
 */
export async function getAccountStatus(client: SupabaseClient, userId: string): Promise<AccountStatus> {
  try {
    const { data, error } = await client
      .from('account_suspensions')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle()

    if (error) return 'unavailable'
    return data ? 'suspended' : 'active'
  } catch {
    return 'unavailable'
  }
}
