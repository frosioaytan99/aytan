import { auth0 } from './lib/auth0'

export async function proxy(request: Request) {
  const response = await auth0.middleware(request)
  const hostname = new URL(request.url).hostname.toLowerCase()

  // Keep every Vercel deployment accessible, but let Google index Railway only.
  if (hostname.endsWith('.vercel.app')) {
    response.headers.set('X-Robots-Tag', 'noindex, follow')
  }

  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)'],
}
