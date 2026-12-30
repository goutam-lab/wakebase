import { createClient } from '@supabase/supabase-js'
import { wrapSupabaseClient } from './wakebase-client.mjs'

export function getServerSupabase(waitUntil) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.WAKEBASE_URL || 'https://fixture.supabase.co'
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.WAKEBASE_PUBLISHABLE_KEY ||
    'sb_publishable_fixture'
  const client = createClient(url, key)
  return wrapSupabaseClient(client, {
    cloudUrl: process.env.WAKEBASE_CLOUD_URL,
    projectToken: process.env.WAKEBASE_PROJECT_TOKEN,
    ...(waitUntil ? { waitUntil } : {})
  })
}
