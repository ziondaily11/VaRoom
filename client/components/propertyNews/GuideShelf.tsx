import React from 'react';
import Link from 'next/link';
import { GUIDES, guideHref, type Guide } from '../../lib/propertyNews/guides';

/** The VaRoom Guides row: cards linking to the evergreen guides (bundled, no request). */
export default function GuideShelf({ guides = GUIDES, title = 'VaRoom Guides', onOpen }: {
  guides?: Guide[];
  title?: string;
  onOpen?: () => void;
}) {
  if (!guides.length) return null;
  return (
    <section className="guide-shelf" aria-labelledby="guide-shelf-title">
      <h2 className="more-stories-title" id="guide-shelf-title">{title}</h2>
      <ul className="guide-list">
        {guides.map((guide) => (
          <li key={guide.slug}>
            <Link className="guide-card" href={guideHref(guide.slug)} onClick={onOpen}>
              <span className="guide-card-image-wrap">
                <img
                  className="guide-card-image"
                  src={guide.hero.src}
                  alt=""
                  width={guide.hero.width}
                  height={guide.hero.height}
                  decoding="async"
                  loading="lazy"
                />
              </span>
              <span className="guide-card-text">
                <span className="guide-card-kicker">{guide.kicker}</span>
                <span className="guide-card-title">{guide.title}</span>
                <span className="guide-card-summary">{guide.summary}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
