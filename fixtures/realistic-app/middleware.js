import { NextResponse } from 'next/server'

export function middleware(request) {
  // Preserve /api/wakebase and /api/existing-digest without auth redirects
  if (
    request.nextUrl.pathname.startsWith('/api/wakebase') ||
    request.nextUrl.pathname.startsWith('/api/existing-digest')
  ) {
    return NextResponse.next()
  }
  const res = NextResponse.next()
  res.headers.set('x-app-middleware', 'active')
  return res
}
