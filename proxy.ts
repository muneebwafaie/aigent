import { clerkMiddleware } from '@clerk/nextjs/server';
import { NextResponse, type NextRequest, type NextFetchEvent } from 'next/server';
import { isOwnerHost, ownerOrigin } from '@/lib/owner-host';
import { workspaceReturn } from '@/lib/owner-navigation';

const withClerk = clerkMiddleware(async (auth, request) => {
  if (request.nextUrl.pathname === '/dashboard' || request.nextUrl.pathname.startsWith('/dashboard/')) {
    if (!(await auth()).isAuthenticated) {
      const signIn = new URL('/sign-in', ownerOrigin());
      signIn.searchParams.set('returnTo', workspaceReturn(request.nextUrl.pathname));
      return NextResponse.redirect(signIn);
    }
  }
}, () => ({ authorizedParties: [ownerOrigin().origin] }));

export default async function proxy(request: NextRequest, event: NextFetchEvent) {
  if ((request.nextUrl.pathname === '/' || ['/appointment', '/order'].includes(request.nextUrl.pathname))) {
    const response = NextResponse.next();
    response.headers.set('Cache-Control', 'private, no-store');
    if (['/appointment', '/order'].includes(request.nextUrl.pathname)) response.headers.set('Referrer-Policy', 'no-referrer');
    return response;
  }
  // Host is the ingress authority. Forwarded host and browser business headers grant no access.
  try {
    if (!isOwnerHost(request.headers.get('host'))) return new NextResponse('Not found', { status: 404 });
  } catch {
    return new NextResponse('Owner workspace configuration is unavailable.', { status: 503 });
  }
  const response = await withClerk(request, event) ?? NextResponse.next();
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = { matcher: ['/', '/appointment', '/order', '/dashboard/:path*', '/sign-in/:path*', '/sign-up/:path*', '/__clerk/:path*'] };
