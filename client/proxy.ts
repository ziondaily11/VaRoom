import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Forwards the API to the Express server on Render, with the secret that
// tells it the request came through Vercel (server/lib/originLock.js).
// Not forwarded: photo redirects (GET /api/photos/<category>/..., the
// vercel.json rewrite, cached by Vercel's CDN; /api/photos/upload-* is
// forwarded), and Property News and calendar feeds (pages/api, served here).
// The /admin dashboard page stays here; only /admin/<path> is the API. Off
// Vercel (local development) nothing is forwarded, as with vercel.json before.

export const API_ORIGIN = (process.env.VAROOM_API_ORIGIN || 'https://server-4jlx.onrender.com').replace(/\/$/, '');
export const ORIGIN_SECRET_HEADER = 'x-origin-secret';

export function proxy(request: NextRequest) {
  if (!process.env.VERCEL) return NextResponse.next();
  const headers = new Headers(request.headers);
  headers.delete(ORIGIN_SECRET_HEADER);
  if (process.env.VERCEL_ORIGIN_SECRET) headers.set(ORIGIN_SECRET_HEADER, process.env.VERCEL_ORIGIN_SECRET);
  return NextResponse.rewrite(new URL(`${request.nextUrl.pathname}${request.nextUrl.search}`, API_ORIGIN), { request: { headers } });
}

export const config = {
  matcher: ['/api/((?!photos/(?!upload-)|news(?:/|$)|calendar/[0-9a-f]{64}).*)', '/admin/:path+'],
};
