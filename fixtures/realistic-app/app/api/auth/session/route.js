export async function GET(request) {
  const hasToken = Boolean(request.headers.get('authorization'))
  return Response.json({ authenticated: hasToken })
}
