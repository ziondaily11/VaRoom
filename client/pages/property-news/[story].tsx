import type { GetStaticPaths, GetStaticProps } from 'next';
import PropertyNewsPage from '../property-news';
import { findPublishedNews, PropertyNewsFeedUnavailable } from '../../lib/propertyNewsFeed';
import { parseNewsRef } from '../../lib/propertyNews/newsLinks';
import type { PropertyNewsItem } from '../../lib/propertyNewsCache';

// /property-news/<short id>-<headline words>. Each story is built on the
// server the first time it is asked for, then served from the CDN and
// rebuilt in the background, so shared links show the story's own headline,
// summary and photo (WhatsApp and other previews), and in-app links open
// from prefetched data.
export const getStaticPaths: GetStaticPaths = () => ({ paths: [], fallback: 'blocking' });

export const getStaticProps: GetStaticProps<{ story: PropertyNewsItem | null }, { story: string }> = async ({ params }) => {
  const ref = parseNewsRef(params?.story);
  if (!ref) return { notFound: true };
  try {
    const found = await findPublishedNews(ref);
    if (!found) return { notFound: true, revalidate: 60 };
    // Page props are JSON: missing fields are left out rather than null.
    const story: PropertyNewsItem = JSON.parse(JSON.stringify(found, (_key, value) => (value === null ? undefined : value)));
    return { props: { story }, revalidate: 300 };
  } catch (error) {
    if (!(error instanceof PropertyNewsFeedUnavailable)) throw error;
    // The feed is down: the page loads the story in the browser and retries soon.
    return { props: { story: null }, revalidate: 5 };
  }
};

// The same component as the front page, so moving between them keeps its state.
export default PropertyNewsPage;
