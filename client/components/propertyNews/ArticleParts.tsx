import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PropertyNewsItem } from '../../lib/propertyNewsCache';
import {
  bodyRepeatsSummary,
  cardLocation,
  classifyParagraph,
  columnSplit,
  detailedLocation,
  formatDate,
  splitArticleParagraphs,
} from '../../lib/propertyNews/articleFormat';

// The pieces of a Property News article page, shared by stories and VaRoom Guides.

// Place on one line, date (and source on articles) on the next.
export function Dateline({ news, detailed = false }: { news: PropertyNewsItem; detailed?: boolean }) {
  const source = detailed ? news.source?.name : undefined;
  return (
    <div className="dateline">
      <span className="dateline-place">{detailed ? detailedLocation(news) : cardLocation(news)}</span>
      <span className="dateline-date">
        {formatDate(news.source?.published_at || news.published_at)}
        {source && <> · via {source}</>}
      </span>
    </div>
  );
}

export function DetailImage({
  src,
  alt,
  caption,
  credit,
  width,
  height,
  onFailed,
}: {
  src?: string;
  alt?: string;
  caption?: string;
  credit?: string;
  width?: number;
  height?: number;
  onFailed?: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  // A prerendered page's image can finish before React hydrates and misses onLoad.
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (ref.current?.complete && ref.current.naturalWidth > 0) setLoaded(true);
  }, [src]);

  if (failed || !src || !src.trim()) return null;

  return (
    <figure className={`detail-image-wrap ${loaded ? 'is-loaded' : ''}`}>
      <img
        ref={ref}
        className="detail-image"
        src={src}
        alt={alt || ''}
        width={width}
        height={height}
        decoding="async"
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setFailed(true);
          if (onFailed) onFailed();
        }}
      />
      {(caption || credit) && (
        <figcaption className="detail-image-caption">
          {caption && <span className="caption-text">{caption}</span>}
          {credit && <span className="caption-credit"> Photo: {credit}</span>}
        </figcaption>
      )}
    </figure>
  );
}

const ShareIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v12M7 8l5-5 5 5" /><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
  </svg>
);

/** Phones open the share sheet; elsewhere the article link is copied. */
export function ShareButton({ title }: { title: string }) {
  const [status, setStatus] = useState('');
  const share = async () => {
    const url = window.location.href;
    const nav = navigator as Navigator & { share?: (data: { title?: string; url?: string }) => Promise<void> };
    if (typeof nav.share === 'function' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
      try { await nav.share({ title, url }); } catch { /* closed */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setStatus('Link copied');
    } catch {
      setStatus('Copy the link from the address bar');
    }
    window.setTimeout(() => setStatus(''), 2200);
  };
  return (
    <span className="article-share">
      <button type="button" className="news-btn" onClick={() => { void share(); }}><ShareIcon />Share</button>
      <span className="share-status" role="status" aria-live="polite">{status}</span>
    </span>
  );
}

// Character-equivalent heights that balance the two newspaper columns.
export const MEDIA_WEIGHT = 700;
const STANDFIRST_WEIGHT = 1.4;
// Without media, shorter stories read better as one column.
const MIN_TWO_COLUMN_CHARS = 1400;

function ArticleBlock({ paragraph, lead }: { paragraph: string; lead: boolean }) {
  const block = classifyParagraph(paragraph);
  if (block.kind === 'subhead') return <h2 className="editorial-subhead">{block.text}</h2>;
  if (block.kind === 'quote') return <blockquote className="editorial-pullquote"><p>{block.text}</p></blockquote>;
  return <p className={lead ? 'detail-lead' : 'detail-p'}>{block.text}</p>;
}

/**
 * The article as a newspaper page: standfirst and the opening paragraphs in
 * the first column; media at the top of the second, with the story
 * continuing beneath it so neither column leaves a blank trail.
 */
export function ArticleColumns({ item, loading, media, mediaWeight }: {
  item: { summary?: string; body?: string };
  loading: boolean;
  media: ReactNode;
  mediaWeight: number;
}) {
  const bodyText = (item.body || '').trim();
  const summaryText = (item.summary || '').trim();
  const paragraphs = bodyText ? splitArticleParagraphs(bodyText) : [];
  const showSummary = Boolean(summaryText) && !(paragraphs.length && bodyRepeatsSummary(summaryText, paragraphs[0]));
  const standfirst = showSummary || (!bodyText && !loading)
    ? <p className="detail-summary">{summaryText || 'Read the full update at the source below.'}</p>
    : null;

  let left: ReactNode;
  let right: ReactNode[] = [];
  if (!bodyText) {
    left = loading
      ? [100, 94, 97, 82].map((width) => <div key={width} className="newspaper-skeleton-line" style={{ width: `${width}%`, marginBottom: '14px' }} />)
      : <div className="detail-notice">Full report not syndicated. Please refer to the official publication source below.</div>;
  } else {
    const blocks = paragraphs.map((p, i) => <ArticleBlock key={i} paragraph={p} lead={i === 0 && !showSummary} />);
    const chars = paragraphs.reduce((n, p) => n + p.length, 0);
    const split = media || chars >= MIN_TWO_COLUMN_CHARS
      ? columnSplit(paragraphs, showSummary ? summaryText.length * STANDFIRST_WEIGHT : 0, mediaWeight)
      : paragraphs.length;
    left = blocks.slice(0, split);
    right = blocks.slice(split);
  }

  const twoColumns = Boolean(media) || right.length > 0;
  return (
    <div className={`article-columns${twoColumns ? '' : ' single'}`}>
      <div className="article-col">
        {standfirst}
        <div className="detail-body">{left}</div>
      </div>
      {twoColumns && (
        <div className="article-col">
          {media}
          {right.length > 0 && <div className="detail-body">{right}</div>}
        </div>
      )}
    </div>
  );
}
