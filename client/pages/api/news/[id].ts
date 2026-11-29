import type { NextApiRequest, NextApiResponse } from 'next';
import { sendInvalidInput, sendPropertyNews } from '../../../lib/propertyNewsApi';
import { findPublishedNews } from '../../../lib/propertyNewsFeed';
import { parseNewsRef } from '../../../lib/propertyNews/newsLinks';

// GET /api/news/:id: one published story with its body, by its whole id or
// by a story link's short id and headline words.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ref = parseNewsRef(req.query.id);
  if (!ref) return sendInvalidInput(res);
  await sendPropertyNews(req, res, 'article', () => findPublishedNews(ref));
}
