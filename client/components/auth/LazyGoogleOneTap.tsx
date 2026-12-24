import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import { useAuth } from '../../lib/auth/AuthProvider';

// Google One Tap's code loads the first time a signed-out visitor is on a
// page anyone can open, then stays mounted so its notice survives the sign-in.
const GoogleOneTap = dynamic(() => import('./GoogleOneTap'), { ssr: false });

const PUBLIC_PAGES = new Set([
  '/', '/marketplace', '/stays', '/properties', '/[username]', '/host/[hostId]', '/property-news', '/property-news/[story]',
  '/property-news/guides/[slug]', '/terms', '/privacy', '/support', '/map',
]);

export default function LazyGoogleOneTap() {
  const { status } = useAuth();
  const { pathname } = useRouter();
  const wanted = status === 'signed-out' && PUBLIC_PAGES.has(pathname);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { if (wanted) setLoaded(true); }, [wanted]);
  return loaded ? <GoogleOneTap wanted={wanted} /> : null;
}
