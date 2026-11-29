import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import type { GetStaticPaths, GetStaticProps } from 'next';
import NewsFrame from '../../../components/propertyNews/NewsFrame';
import GuideShelf from '../../../components/propertyNews/GuideShelf';
import { ArticleColumns, Dateline, DetailImage, MEDIA_WEIGHT, ShareButton } from '../../../components/propertyNews/ArticleParts';
import { GUIDES, findGuide, formatReviewed, guideHref, readingMinutes } from '../../../lib/propertyNews/guides';
import { GUIDE_BODIES } from '../../../lib/propertyNews/guideArticles';
import { moreStories } from '../../../lib/propertyNews/articleFormat';
import { newsHref } from '../../../lib/propertyNews/newsLinks';
import { getCachedNewsList, setCachedNewsList, type PropertyNewsItem } from '../../../lib/propertyNewsCache';
import { fetchNewsList } from '../../../lib/propertyNews/newsRequests';
import { useAuth } from '../../../lib/auth/AuthProvider';
import { accountRole } from '../../../lib/types/profile';

interface GuidePageProps {
  slug: string;
  body: string;
}

// Built once per guide at deploy: the text arrives in the page, with no request.
export const getStaticPaths: GetStaticPaths = () => ({
  paths: GUIDES.map((guide) => ({ params: { slug: guide.slug } })),
  fallback: false,
});

export const getStaticProps: GetStaticProps<GuidePageProps, { slug: string }> = ({ params }) => {
  const slug = params?.slug || '';
  const body = GUIDE_BODIES[slug];
  if (!findGuide(slug) || !body) return { notFound: true };
  return { props: { slug, body: body.trim() } };
};

export default function GuidePage({ slug, body }: GuidePageProps) {
  const guide = findGuide(slug)!;
  const auth = useAuth();
  const signedIn = auth.status === 'signed-in';
  const homeHref = signedIn ? (accountRole(auth.profile) === 'client' ? '/client-home' : '/host-home') : '/';

  // The latest stories under the guide: the saved front page, else fetched quietly.
  const [news, setNews] = useState<PropertyNewsItem[] | null>(null);
  useEffect(() => {
    const cached = getCachedNewsList();
    if (cached && cached.items.length) { setNews(cached.items); return undefined; }
    const controller = new AbortController();
    fetchNewsList(controller.signal).then((items) => { setNews(items); setCachedNewsList(items); }, () => { /* the guide stands alone */ });
    return () => controller.abort();
  }, []);
  const latest = moreStories(news, '');
  const reviewed = formatReviewed(guide.reviewed);

  return (
    <NewsFrame
      title={`${guide.title} — VaRoom Guides`}
      description={guide.summary}
      share={{ title: guide.title, description: guide.summary, path: guideHref(slug), image: `/assets/guides/${slug}-share.jpg` }}
      homeHref={homeHref}
      signedIn={signedIn}
      nav={<Link href="/property-news" className="newspaper-nav-link" aria-label="Return to all property news">← Front Page</Link>}
    >
      <article className="detail">
        <div className="newspaper-article-container">
          <header className="article-header">
            <div className="article-category-row">
              <p className="eyebrow">VaRoom Guide · {guide.kicker}</p>
            </div>
            <h1 className="article-headline">{guide.title}</h1>
            <div className="article-tools">
              <div className="dateline">
                <span className="dateline-place">VaRoom Guides</span>
                <span className="dateline-date">Reviewed {reviewed}</span>
              </div>
              <ShareButton title={guide.title} />
            </div>
          </header>

          <div className="editorial-divider" />

          <ArticleColumns
            item={{ summary: guide.summary, body }}
            loading={false}
            mediaWeight={MEDIA_WEIGHT * 2}
            media={(
              <aside className="article-media" aria-label="Article Media">
                {[guide.hero, guide.support].map((photo) => (
                  <DetailImage key={photo.src} src={photo.src} alt={photo.alt} caption={photo.caption} credit={photo.credit} width={photo.width} height={photo.height} />
                ))}
              </aside>
            )}
          />

          <div className="editorial-divider" />

          <div className="fact-grid">
            <div><span className="fact-label">Written for</span><span className="fact-value">{guide.audience}</span></div>
            <div><span className="fact-label">Reading time</span><span className="fact-value">{readingMinutes(body)} min read</span></div>
            <div><span className="fact-label">Last reviewed</span><span className="fact-value">{reviewed}</span></div>
          </div>

          <div className="source-box">
            <strong>About VaRoom Guides</strong>
            <br />
            Written by the VaRoom team to help you rent, host and buy property in Kenya with confidence.
            Guides are general information, not legal advice.
          </div>

          <GuideShelf guides={GUIDES.filter((g) => g.slug !== slug)} title="More VaRoom Guides" />

          {latest.length > 0 && (
            <section className="more-stories" aria-labelledby="latest-news-title">
              <h2 className="more-stories-title" id="latest-news-title">Latest news</h2>
              <ul className="more-stories-list">
                {latest.map((story) => (
                  <li key={story.id}>
                    <Link className="more-story-link" href={newsHref(story)}>
                      <h3>{story.title}</h3>
                      <Dateline news={story} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="back-front"><Link href="/property-news" className="news-btn">← Front page</Link></div>
        </div>
      </article>
    </NewsFrame>
  );
}

GuidePage.getLayout = (page: React.ReactElement) => page;
// Phones: the hamburger opens the account's sidebar as a drawer (_app mounts it).
GuidePage.phoneMenu = true;
