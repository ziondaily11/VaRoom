import React, { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import {
  PropertyNewsItem,
  getCachedNewsList,
  setCachedNewsList,
  getCachedArticle,
  getCachedPreview,
  setCachedArticle,
  saveScrollPosition,
  getScrollPosition,
} from '../lib/propertyNewsCache';
import { toExcerpt } from '../lib/propertyNewsExcerpt';
import {
  articleMedia,
  detailedLocation,
  formatDate,
  getRegulatoryStatus,
  moreStories,
  safeSourceUrl,
} from '../lib/propertyNews/articleFormat';
import { fetchNewsArticle, fetchNewsList } from '../lib/propertyNews/newsRequests';
import { useAuth } from '../lib/auth/AuthProvider';
import { accountRole } from '../lib/types/profile';
import { errorMessage } from '../lib/errors';
import { loginUrl } from '../lib/safeRedirect';
import NewsFrame, { type SharePreview } from '../components/propertyNews/NewsFrame';
import { STORY_ROUTE, newsHref, parseNewsRef } from '../lib/propertyNews/newsLinks';
import { ArticleColumns, Dateline, DetailImage, MEDIA_WEIGHT, ShareButton } from '../components/propertyNews/ArticleParts';
import GuideShelf from '../components/propertyNews/GuideShelf';

function NewsCardImage({ src }: { src?: string }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  if (failed || !src || !src.trim()) return null;

  return (
    <div className={`news-card-image-wrap ${loaded ? 'is-loaded' : ''}`}>
      <img
        className="news-card-image"
        src={src}
        alt=""
        decoding="async"
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    </div>
  );
}

// Fills the lead story's right trail; reports failure so the trail can be dropped.
function LeadImage({ src, onFailed }: { src: string; onFailed: () => void }) {
  const [loaded, setLoaded] = useState(false);

  return (
    <div className={`lead-image-frame ${loaded ? 'is-loaded' : ''}`}>
      <img
        className="lead-image"
        src={src}
        alt=""
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={onFailed}
      />
    </div>
  );
}

const NewsIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2-2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2" />
    <path d="M18 14h-8" />
    <path d="M15 18h-5" />
    <path d="M10 6h8v4h-8V6Z" />
  </svg>
);

/** Only when the news loaded and there is really nothing to show. */
function EmptyState() {
  return (
    <div className="state">
      <div className="state-icon-wrap"><NewsIcon /></div>
      <div className="state-title">All caught up</div>
      <p className="state-desc">There are no property updates right now. New stories appear here as soon as they are published.</p>
    </div>
  );
}

/** The news or an article could not load: say so, and offer a way forward. */
function ErrorState({ title, onRetry, retrying, backToFront = false }: { title: string; onRetry: () => void; retrying: boolean; backToFront?: boolean }) {
  return (
    <div className="state" role="alert">
      <div className="state-icon-wrap"><NewsIcon /></div>
      <div className="state-title">{title}</div>
      <p className="state-desc">Please check your connection and try again.</p>
      <div className="state-actions">
        <button type="button" className="news-btn primary" onClick={onRetry} disabled={retrying}>{retrying ? 'Trying again…' : 'Try again'}</button>
        {backToFront && <Link href="/property-news" className="news-btn">Front page</Link>}
      </div>
    </div>
  );
}

// Shared link previews: the front page, and a story without its own photo.
const FRONT_PAGE_IMAGE = '/assets/hero-nairobi-skyline.jpg';

/**
 * The front page (/property-news) and every story (/property-news/[story],
 * which renders this same component, so moving between them keeps its state).
 * A story arrives built on the server (`story`); it is null only when the
 * feed was down while the page was built, and then it loads here.
 */
export default function PropertyNewsPage({ story }: { story?: PropertyNewsItem | null }) {
  const router = useRouter();
  const articleRef = router.pathname === STORY_ROUTE && router.query.story ? String(router.query.story) : null;

  const [revealing, setRevealing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [newsItems, setNewsItems] = useState<PropertyNewsItem[] | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState(false);

  const [fetchedItem, setFetchedItem] = useState<PropertyNewsItem | null>(null);
  const detailItem = articleRef ? story || fetchedItem : null;
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(false);

  const [failedImageUrls, setFailedImageUrls] = useState<Record<string, boolean>>({});

  const scrollRestoredRef = useRef(false);


  // The way back: signed in, the account's own home (from the verified
  // profile); visitors go to the VaRoom site and can log in.
  const auth = useAuth();
  const verifiedRole = accountRole(auth.profile);
  const signedIn = auth.status === 'signed-in';
  const homeHref = signedIn ? (verifiedRole === 'client' ? '/client-home' : '/host-home') : '/';

  // Fetch or restore news index
  const loadIndexNews = useCallback(async (signal?: AbortSignal, force = false) => {
    const cached = getCachedNewsList();
    if (cached && cached.items.length > 0) {
      setNewsItems(cached.items);
      setListLoading(false);
      if (cached.isFresh && !force) {
        return;
      }
    }

    const firstShow = !cached || cached.items.length === 0;
    if (force || firstShow) {
      setListLoading(true);
    }
    setListError(false);
    try {
      const validItems = await fetchNewsList(signal, force);
      if (!signal?.aborted) {
        // Stories fade in only the first time they arrive (not from the saved copy).
        if (firstShow) setRevealing(true);
        setNewsItems(validItems);
        setCachedNewsList(validItems);
        setListLoading(false);
        setListError(false);
      }
    } catch (err) {
      if (signal?.aborted) return;
      console.warn('Property news fetch notice:', errorMessage(err) || err);
      setListError(true);
      setListLoading(false);
    }
  }, []);

  // A story the server could not build: the saved copy first, else fetched.
  const loadDetail = useCallback(async (ref: string, signal?: AbortSignal) => {
    setFailedImageUrls({});
    const shortId = parseNewsRef(ref)?.shortId || ref;
    const known = getCachedNewsList()?.items.find((item) => String(item.id).startsWith(shortId));
    const completeCached = known ? getCachedArticle(String(known.id)) : null;
    if (completeCached && completeCached.body && completeCached.body.trim()) {
      setFetchedItem(completeCached);
      setDetailLoading(false);
      setDetailError(false);
      return;
    }

    // The headline, photo and place from the saved front page while the body loads.
    const preview = known ? getCachedPreview(String(known.id)) : null;
    setFetchedItem(preview);
    setDetailLoading(true);
    setDetailError(false);

    try {
      const fullItem = await fetchNewsArticle(ref, signal);
      if (!signal?.aborted) {
        setFetchedItem(fullItem);
        setCachedArticle(String(fullItem.id), fullItem);
        setDetailLoading(false);
      }
    } catch (err) {
      if (signal?.aborted) return;
      console.warn('Property news article detail notice:', errorMessage(err) || err);
      if (!preview) {
        setDetailError(true);
      }
      setDetailLoading(false);
    }
  }, []);

  // React to route changes between Index and Detail
  useEffect(() => {
    if (!router.isReady) return;
    const controller = new AbortController();

    if (!articleRef) {
      void loadIndexNews(controller.signal);
    } else if (story) {
      setFailedImageUrls({});
      setDetailError(false);
      setDetailLoading(false);
      setCachedArticle(String(story.id), story);
      // One address per story: old and shortened links settle on it.
      const href = newsHref(story);
      if (router.asPath.split(/[?#]/)[0] !== href) void router.replace(href, undefined, { shallow: true, scroll: false });
    } else {
      void loadDetail(articleRef, controller.signal);
    }

    return () => {
      controller.abort();
    };
  }, [router, articleRef, story, loadDetail, loadIndexNews]);

  // Restore scroll position when returning to the index view
  useEffect(() => {
    if (!articleRef && newsItems && newsItems.length > 0 && !scrollRestoredRef.current) {
      const savedY = getScrollPosition();
      if (savedY > 0) {
        scrollRestoredRef.current = true;
        requestAnimationFrame(() => {
          window.scrollTo({ top: savedY, behavior: 'auto' });
        });
      }
    }
    if (articleRef) {
      scrollRestoredRef.current = false;
    }
  }, [articleRef, newsItems]);

  // Track scroll position before navigating away from index
  const handleArticleClick = () => {
    if (typeof window !== 'undefined') {
      saveScrollPosition(window.scrollY);
    }
  };

  // The reveal plays once.
  useEffect(() => {
    if (!revealing) return undefined;
    const timer = window.setTimeout(() => setRevealing(false), 700);
    return () => window.clearTimeout(timer);
  }, [revealing]);

  // An article ends with other stories: the saved front page, else fetched quietly.
  useEffect(() => {
    if (!articleRef || newsItems) return undefined;
    const controller = new AbortController();
    const cached = getCachedNewsList();
    if (cached && cached.items.length) setNewsItems(cached.items);
    else fetchNewsList(controller.signal).then((items) => { setNewsItems(items); setCachedNewsList(items); }, () => { /* the article stands alone */ });
    return () => controller.abort();
  }, [articleRef, newsItems]);

  const retryList = async () => {
    setRetrying(true);
    await loadIndexNews(undefined, true);
    setRetrying(false);
  };
  const retryArticle = async () => {
    if (!articleRef) return;
    setRetrying(true);
    await loadDetail(articleRef);
    setRetrying(false);
  };

  const handleImageFail = (url: string) => {
    setFailedImageUrls((prev) => ({ ...prev, [url]: true }));
  };

  // Compile available images and check conditional layout state
  const { activeImages, hasVideo, hasMedia } = articleMedia(detailItem, failedImageUrls);

  const pageTitle = detailItem
    ? `${detailItem.title} — VaRoom Property News`
    : 'Property News on VaRoom';
  const share: SharePreview | null = detailItem
    ? { title: detailItem.title, description: detailItem.summary || 'Kenyan property news on VaRoom.', path: newsHref(detailItem), image: detailItem.image_url || FRONT_PAGE_IMAGE }
    : articleRef ? null : { title: 'Property News on VaRoom', description: 'Kenyan property, land and housing news, every day on VaRoom.', path: '/property-news', image: FRONT_PAGE_IMAGE };

  const mastheadDate = detailItem?.source?.published_at || detailItem?.published_at;

  return (
    <NewsFrame
      title={pageTitle}
      share={share}
      mastheadDate={mastheadDate}
      homeHref={homeHref}
      signedIn={signedIn}
      nav={articleRef ? (
        <Link href="/property-news" className="newspaper-nav-link" aria-label="Return to all property news">
          ← Front Page
        </Link>
      ) : (
        <>
          <button
            type="button"
            className="newspaper-nav-link"
            onClick={() => { void loadIndexNews(undefined, true); }}
            disabled={listLoading}
          >
            Refresh
          </button>
          {signedIn ? (
            <Link href={homeHref} className="newspaper-nav-link" aria-label="Back to your VaRoom home">
              ← Home
            </Link>
          ) : (
            <Link href={loginUrl('/property-news')} className="newspaper-nav-link">
              Log in
            </Link>
          )}
        </>
      )}
    >
          {articleRef ? (
            /* =================== ARTICLE DETAIL VIEW =================== */
            <article className="detail" id="news-detail" aria-live="polite">
              {detailError && !detailItem ? (
                <ErrorState title="This story could not load" onRetry={() => { void retryArticle(); }} retrying={retrying} backToFront />
              ) : !detailItem ? (
                <div className="newspaper-skeleton-box">
                  <div className="newspaper-skeleton-line" style={{ height: '36px', width: '80%', marginBottom: '1.2rem' }}></div>
                  <div className="newspaper-skeleton-line" style={{ height: '20px', width: '40%', marginBottom: '2rem' }}></div>
                  <div className="newspaper-skeleton-line" style={{ height: '240px', width: '100%' }}></div>
                </div>
              ) : (
                <div className="newspaper-article-container">
                  {/* ARTICLE HEADER */}
                  <header className="article-header">
                    <div className="article-category-row">
                      <p className="eyebrow">{detailItem.category ? detailItem.category.toUpperCase() : 'Property Intelligence'}</p>
                    </div>

                    <h1 className="article-headline">{detailItem.title}</h1>

                    <div className="article-tools">
                      <Dateline news={detailItem} detailed />
                      <ShareButton title={detailItem.title} />
                    </div>
                  </header>

                  <div className="editorial-divider" />

                  <ArticleColumns
                    item={detailItem}
                    loading={detailLoading}
                    mediaWeight={hasMedia ? MEDIA_WEIGHT * Math.max(1, activeImages.length + (hasVideo ? 1 : 0)) : 0}
                    media={hasMedia && (
                      <aside className="article-media" aria-label="Article Media">
                        {hasVideo && (
                          <div className="newspaper-video-box">
                            <video
                              className="newspaper-video"
                              controls
                              preload="metadata"
                              src={detailItem.video_url}
                              poster={detailItem.video_thumbnail || detailItem.poster || detailItem.image_url || undefined}
                            >
                              Your browser does not support video playback.
                            </video>
                            {(detailItem.video_caption || detailItem.source?.name) && (
                              <figcaption className="detail-image-caption">
                                {detailItem.video_caption || 'Video Coverage'}
                                {detailItem.source?.name && <span className="caption-credit"> — {detailItem.source.name}</span>}
                              </figcaption>
                            )}
                          </div>
                        )}

                        {activeImages.map((img, i) => (
                          <DetailImage
                            key={img.url + i}
                            src={img.url}
                            alt={detailItem.title}
                            caption={img.caption}
                            credit={img.credit}
                            onFailed={() => handleImageFail(img.url)}
                          />
                        ))}
                      </aside>
                    )}
                  />

                  {/* FACT GRID AND SOURCE VERIFICATION */}
                  <div className="editorial-divider" />

                  <div className="fact-grid">
                    <div>
                      <span className="fact-label">Location</span>
                      <span className="fact-value">{detailedLocation(detailItem)}</span>
                    </div>
                    <div>
                      <span className="fact-label">Current status</span>
                      <span className="fact-value">
                        {getRegulatoryStatus(detailItem)?.label || 'Reported update'}
                      </span>
                    </div>
                    <div>
                      <span className="fact-label">Published</span>
                      <span className="fact-value">
                        {formatDate(detailItem.source?.published_at || detailItem.published_at)}
                      </span>
                    </div>
                  </div>

                  {detailItem.source?.name && (
                    <div className="source-box">
                      {safeSourceUrl(detailItem.source.url) ? (
                        <a
                          className="source-link"
                          href={safeSourceUrl(detailItem.source.url)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Source · {detailItem.source.name}
                        </a>
                      ) : (
                        <strong>Source · {detailItem.source.name}</strong>
                      )}
                      <br />
                      This VaRoom summary is based on the linked source. Regulatory status reflects
                      the published record and is not legal advice.
                    </div>
                  )}

                  {/* More stories: the next headlines, so readers don't have to go back first. */}
                  {moreStories(newsItems, String(detailItem.id)).length > 0 && (
                    <section className="more-stories" aria-labelledby="more-stories-title">
                      <h2 className="more-stories-title" id="more-stories-title">More stories</h2>
                      <ul className="more-stories-list">
                        {moreStories(newsItems, String(detailItem.id)).map((other) => (
                          <li key={other.id}>
                            <Link className="more-story-link" href={newsHref(other)}>
                              <h3>{other.title}</h3>
                              <Dateline news={other} />
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  <div className="back-front"><Link href="/property-news" className="news-btn">← Front page</Link></div>
                </div>
              )}
            </article>
          ) : (
            /* =================== NEWS INDEX VIEW =================== */
            <section id="news-index" aria-live="polite">
              {listLoading && !newsItems ? (
                <div className="index-loading-grid">
                  <div className="newspaper-skeleton-box" style={{ height: '220px' }}></div>
                  <div className="newspaper-skeleton-box" style={{ height: '220px' }}></div>
                  <div className="newspaper-skeleton-box" style={{ height: '220px' }}></div>
                </div>
              ) : listError && (!newsItems || newsItems.length === 0) ? (
                <><ErrorState title="News could not load" onRetry={() => { void retryList(); }} retrying={retrying} /><GuideShelf onOpen={handleArticleClick} /></>
              ) : !newsItems || newsItems.length === 0 ? (
                <><EmptyState /><GuideShelf onOpen={handleArticleClick} /></>
              ) : (
                <div className={`newspaper-front-page${revealing ? ' is-revealing' : ''}`}>
                  {listError && (
                    <p className="news-refresh-error" role="status">
                      Property News could not be refreshed. Showing previously loaded articles.
                    </p>
                  )}
                  {/* Lead Featured Article (Newspaper Top Headline) */}
                  {newsItems.length > 0 && (() => {
                    const lead = newsItems[0];
                    const leadSource = lead.source || {};
                    const leadSourceUrl = safeSourceUrl(leadSource.url);
                    const leadImageUrl = (lead.image_url || '').trim();
                    const leadHasImage = Boolean(leadImageUrl) && !failedImageUrls[leadImageUrl];

                    return (
                      <article className={`frontpage-lead-article ${leadHasImage ? 'has-image' : 'no-image'}`}>
                        <div className="lead-text-trail">
                          {lead.category && <span className="lead-kicker">{lead.category}</span>}
                          <Link
                            className="lead-headline-link"
                            href={newsHref(lead)}
                            onClick={handleArticleClick}
                          >
                            <h2 className="lead-headline">{lead.title}</h2>
                          </Link>
                          <p className="lead-excerpt">
                            {toExcerpt(lead.summary) || 'Read the lead Kenyan property and regulatory update on VaRoom.'}
                          </p>
                          <Dateline news={lead} />
                          {leadSource.name && (
                            <div className="news-card-source">
                              {leadSourceUrl ? (
                                <a
                                  className="news-card-source-link"
                                  href={leadSourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  Source · {leadSource.name}
                                </a>
                              ) : (
                                `Source · ${leadSource.name}`
                              )}
                            </div>
                          )}
                        </div>

                        {leadHasImage && (
                          <div className="lead-image-trail">
                            <Link
                              href={newsHref(lead)}
                              onClick={handleArticleClick}
                              className="lead-image-link"
                            >
                              <LeadImage src={leadImageUrl} onFailed={() => handleImageFail(leadImageUrl)} />
                            </Link>
                            <p className="frontpage-image-caption">
                              {leadSource.name ? `Reported by ${leadSource.name}` : 'Kenya Property Report'}
                            </p>
                          </div>
                        )}
                      </article>
                    );
                  })()}

                  {/* VaRoom Guides: the evergreen articles, always on the front page. */}
                  <GuideShelf onOpen={handleArticleClick} />

                  <div className="editorial-divider" />

                  {/* Multi-Column Newspaper Article Grid */}
                  <div className="news-list" id="news-list">
                    {newsItems.slice(1).map((news) => {
                      const source = news.source || {};
                      const sourceUrl = safeSourceUrl(source.url);

                      return (
                        <article className="news-card" key={news.id}>
                          <Link
                            className="news-card-main"
                            href={newsHref(news)}
                            onClick={handleArticleClick}
                          >
                            <h2>{news.title}</h2>
                            <p>
                              {toExcerpt(news.summary) || 'Read the latest property update from VaRoom.'}
                            </p>
                            <Dateline news={news} />
                            {news.image_url && <NewsCardImage src={news.image_url} />}
                          </Link>

                          {source.name && (
                            <div className="news-card-source">
                              {sourceUrl ? (
                                <a
                                  className="news-card-source-link"
                                  href={sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  Source · {source.name}
                                </a>
                              ) : (
                                `Source · ${source.name}`
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}
    </NewsFrame>
  );
}

PropertyNewsPage.getLayout = (page: React.ReactElement) => page;
// Phones: the hamburger opens the account's sidebar as a drawer (_app mounts it).
PropertyNewsPage.phoneMenu = true;
