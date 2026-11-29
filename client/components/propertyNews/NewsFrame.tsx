import React, { type ReactNode } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { formatMastheadDate, formatMastheadShort } from '../../lib/propertyNews/articleFormat';
import { PROPERTY_NEWS_STYLES } from './propertyNewsStyles';
import MenuButton from '../shell/MenuButton';

/**
 * The newspaper around every Property News page (front page, stories and
 * VaRoom Guides): fonts, styles, the masthead and the main column. `nav` is
 * the masthead's links on the right.
 */
export default function NewsFrame({ title, description, mastheadDate, homeHref, signedIn, nav, children }: {
  title: string;
  description?: string;
  mastheadDate?: string;
  homeHref: string;
  signedIn: boolean;
  nav: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <Head>
        <title>{title}</title>
        {description && <meta name="description" content={description} />}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,600;0,9..144,700;0,9..144,900;1,9..144,400;1,9..144,700&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;0,6..72,700;1,6..72,400&family=Inter:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </Head>

      <style dangerouslySetInnerHTML={{ __html: PROPERTY_NEWS_STYLES }} />
      <div className="property-news-root">
        {/* NEWSPAPER MASTHEAD */}
        <header className="newspaper-masthead-container">
          <div className="masthead-topbar">
            <div className="masthead-brand-row">
              <MenuButton />
              <Link href={homeHref} className="masthead-brand" aria-label={signedIn ? 'VaRoom home' : 'VaRoom'}><span className="masthead-badge-va">Va</span>Room</Link>
            </div>
            <div className="masthead-date-nav">
              <span className="masthead-date-text">
                <span className="masthead-date-long">{formatMastheadDate(mastheadDate)}</span>
                <span className="masthead-date-short">{formatMastheadShort(mastheadDate)}</span>
              </span>
              {nav}
            </div>
          </div>

          <div className="masthead-rule-thick" />
          <div className="masthead-rule-thin" />

          <div className="masthead-center">
            <Link href="/property-news" className="masthead-title-link">
              <h1 className="masthead-title">DAILY NEWS</h1>
            </Link>
          </div>

          <div className="masthead-rule-thin" />
          <div className="masthead-rule-thick" />
        </header>

        <main className="newspaper-main">{children}</main>
      </div>
    </>
  );
}
