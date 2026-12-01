import type { NextApiRequest, NextApiResponse } from 'next';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../../../lib/supabase/config';
import { MAX_SPACE_PAGE, fetchSpacePage, spaceNicheById } from '../../../lib/landing/featuredSpaces';

// GET /api/landing/spaces?niche=property&page=0: more listings for a landing
// card to move on to once it has shown what it started with. Vercel's CDN
// serves each (niche, page) from its cache for s-maxage seconds and keeps
// serving the last copy while it refreshes, so any number of visitors cost
// about one database query per page.
const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=3600';

const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.status(405).json({ detail: 'Method not allowed.' });
    return;
  }
  const niche = spaceNicheById(req.query.niche);
  const raw = typeof req.query.page === 'string' ? req.query.page : '0';
  const page = /^\d{1,3}$/.test(raw) ? Number(raw) : -1;
  if (!niche || page < 0 || page > MAX_SPACE_PAGE) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(422).json({ error: 'Invalid input' });
    return;
  }
  try {
    const result = await fetchSpacePage(client, niche, page);
    res.setHeader('Cache-Control', CACHE_CONTROL);
    res.status(200).json(result);
  } catch (error) {
    console.error('Landing spaces page unavailable:', error);
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ detail: 'More spaces are temporarily unavailable.' });
  }
}
