import { after } from 'next/server'
import { getServerSupabase } from '../../../lib/supabase.js'

export async function GET(request) {
  const url = new URL(request.url)
  const sb = getServerSupabase(p => after(() => p))
  if (url.searchParams.get('fail') === '1') {
    const res = await sb.from('nonexistent_wakebase_table').select('id').limit(1)
    return Response.json({ ok: false, error: res.error?.message ?? 'failed' }, { status: 200 })
  }
  const res = await sb.from('wakebase_probe').select('id').limit(1)
  return Response.json({ ok: !res.error, count: res.data?.length ?? 0 })
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}))
  return Response.json({ created: body?.name ?? 'item' }, { status: 201 })
}
