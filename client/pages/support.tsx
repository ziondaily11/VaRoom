import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import BrandFont from '../components/BrandFont';
import { useRouter } from 'next/router';
import { useAuth } from '../lib/auth/AuthProvider';
import { getSupabaseClient } from '../lib/supabase/client';
import { accountRole } from '../lib/types/profile';
import { HELP_ARTICLES, HELP_TOPICS, searchHelpArticles, stepParts, supportHomeHref, type HelpTopic, type SupportFlow } from '../lib/support/support';
import SupportDialog from '../components/support/SupportDialog';
import RateVaroom from '../components/support/RateVaroom';
import { takeSupportHandoff } from '../lib/support/handoff';
import { SUPPORT_STYLES } from '../components/support/supportStyles';
import MenuButton from '../components/shell/MenuButton';
import { MoonIcon } from '../components/profile/ProfileIcons';
import { toggleTheme } from '../lib/theme';

// Help & Support, in two views on one page (so the page stays mounted when
// you switch): Help & Guides (search, categories, the selected article) and
// Talk to us (report a bug, request a feature, contact support, account help,
// Rate VaRoom). A standalone page on a black canvas that opens in its own tab
// (like the legal pages), so it has no app navigation. Identity and role come
// from AuthProvider.
//
// The moon switches light and dark (the site's display setting); Support is
// dark unless Light was chosen.
//
// Talk to us is ?view=talk-to-us. From the sign-in panel ("Trouble signing in?")
// the page opens on it with account help (?topic=account) and the email typed
// there, handed over through localStorage and shown masked; "Talk to us" on an
// Enterprise package (?ask=enterprise) opens the ticket form. An article can be
// linked as #help-<id>.

const ACTIONS: Array<{ flow: SupportFlow; icon: string; title: string; text: string }> = [
  { flow: 'bug', icon: '⚙', title: 'Report a bug', text: 'Something not working? Tell us what happened.' },
  { flow: 'feature', icon: '✦', title: 'Request a feature', text: 'An idea that would make VaRoom better.' },
  { flow: 'ticket', icon: '✉', title: 'Contact support', text: "Tell us what you need. We'll reply by email." },
  { flow: 'account', icon: '◎', title: 'Help with my account', text: "Can't sign in, suspended, deactivated, or a code that didn't arrive." },
];

const articleAnchor = (id: string) => `help-${id}`;

/** The soft glowing question mark in the hero (no image to download). */
const HeroArt = () => (
  <svg className="hero-art" viewBox="0 0 210 240" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="hero-q" x1="30" y1="20" x2="170" y2="230" gradientUnits="userSpaceOnUse"><stop style={{ stopColor: 'var(--art)' }} stopOpacity=".95" /><stop offset="1" stopColor="#ed2347" stopOpacity=".75" /></linearGradient>
      <filter id="hero-glow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="9" /></filter>
    </defs>
    <g stroke="url(#hero-q)" strokeWidth="26" strokeLinecap="round" fill="none">
      <path d="M62 82c0-30 18-50 45-50s45 18 45 42c0 22-20 32-35 46-8 8-10 16-10 28" filter="url(#hero-glow)" opacity=".7" />
      <path d="M62 82c0-30 18-50 45-50s45 18 45 42c0 22-20 32-35 46-8 8-10 16-10 28" />
    </g>
    <circle cx="107" cy="196" r="15" fill="url(#hero-q)" />
  </svg>
);

export default function SupportPage() {
  const { status, session, user, profile } = useAuth();
  const router = useRouter();
  const [handoffEmail, setHandoffEmail] = useState('');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(HELP_ARTICLES[0].id);
  const [openTopic, setOpenTopic] = useState<HelpTopic | null>(HELP_ARTICLES[0].topic);
  const [flow, setFlow] = useState<SupportFlow | null>(null);
  const [dark, setDark] = useState(true);
  const cardRef = useRef<HTMLElement | null>(null);

  const role = accountRole(profile && user && profile.id === user.id ? profile : null);
  const homeHref = user ? supportHomeHref(role) : '/';
  const metadata = (user?.user_metadata || {}) as { full_name?: string; name?: string };
  const name = (profile && user && profile.id === user.id && profile.full_name)
    || metadata.full_name || metadata.name
    || (user?.email ? user.email.split('@')[0] : 'VaRoom member');

  const results = useMemo(() => searchHelpArticles(query), [query]);
  const searching = query.trim() !== '';
  const article = HELP_ARTICLES.find((item) => item.id === selectedId) ?? HELP_ARTICLES[0];
  const enterprise = router.isReady && router.query.ask === 'enterprise';
  const talkView = router.isReady && (router.query.view === 'talk-to-us' || router.query.topic === 'account' || enterprise);

  const showView = (next: 'help' | 'talk') => {
    void router.replace(next === 'talk' ? { pathname: '/support', query: { view: 'talk-to-us' } } : '/support', undefined, { shallow: true });
  };

  useEffect(() => { setDark(document.documentElement.getAttribute('data-theme') !== 'light'); }, []);

  // Arriving from the sign-in panel: the email typed there, and account help open.
  useEffect(() => {
    const email = takeSupportHandoff();
    if (email) setHandoffEmail(email);
  }, []);
  useEffect(() => {
    if (router.isReady && router.query.topic === 'account') setFlow('account');
  }, [router.isReady, router.query.topic]);
  // "Talk to us" on an Enterprise package (/pricing): the ticket form, already titled.
  useEffect(() => { if (enterprise) setFlow('ticket'); }, [enterprise]);

  /** Show an article's steps, with its category open, and bring it into view. */
  const openArticle = useCallback((id: string) => {
    const found = HELP_ARTICLES.find((item) => item.id === id);
    if (!found) return;
    setSelectedId(id);
    setOpenTopic(found.topic);
    try { window.history.replaceState(window.history.state, '', `#${articleAnchor(id)}`); } catch { /* the address is only a convenience */ }
    window.requestAnimationFrame(() => cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  }, []);

  // A linked article (#help-<id>) opens on arrival.
  useEffect(() => {
    const id = window.location.hash.replace(/^#help-/, '');
    if (id && id !== window.location.hash) openArticle(id);
  }, [openArticle]);

  const search = (event: React.FormEvent) => {
    event.preventDefault();
    if (results[0]) { openArticle(results[0].id); setQuery(''); }
  };

  const getAccessToken = useCallback(async () => {
    if (session?.access_token) return session.access_token;
    const client = getSupabaseClient();
    return client ? (await client.auth.getSession()).data.session?.access_token ?? null : null;
  }, [session]);

  const closeDialog = useCallback(() => setFlow(null), []);

  return (
    <>
      <Head>
        <title>Help & Support — VaRoom</title>
      </Head>
      <BrandFont />
      <style dangerouslySetInnerHTML={{ __html: SUPPORT_STYLES }} />
      <div className="page support-page">
        <header className="topbar">
          <div className="topbar-left">
            <MenuButton />
            <a className="logo" href={homeHref} id="support-home-logo"><span className="va">Va</span>Room</a>
          </div>
          <nav className="pill-nav" aria-label="Help & Support">
            <a href={homeHref}>Home</a>
            <button type="button" className={talkView ? '' : 'is-active'} aria-current={talkView ? undefined : 'page'} onClick={() => showView('help')}>Help &amp; Guides</button>
            <button type="button" className={talkView ? 'is-active' : ''} aria-current={talkView ? 'page' : undefined} onClick={() => showView('talk')}>Talk to us</button>
          </nav>
          <div className="topbar-right">
            <button type="button" className="mode-toggle" aria-pressed={dark} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setDark(toggleTheme(router.asPath) === 'dark')}><MoonIcon /></button>
            {status === 'signed-out' && <a className="nav-login" href="/?auth=login&redirect=%2Fsupport">Log in</a>}
          </div>
        </header>

        <main>
          {talkView ? (
            <>
              <section className="hero-card" aria-labelledby="support-heading">
                <HeroArt />
                <div className="hero-text">
                  <h1 id="support-heading">Talk to us</h1>
                  <p className="hero-copy">Found a problem, have an idea, or need a hand? Pick what fits and tell us. We reply by email.</p>
                </div>
              </section>
              <div className="talk-grid">
                {ACTIONS.map((action) => (
                  <button key={action.flow} className={`action${flow === action.flow ? ' is-active' : ''}`} type="button" data-support-action={action.flow} onClick={() => setFlow(action.flow)}>
                    <span className="action-icon" aria-hidden="true">{action.icon}</span>
                    <h3>{action.title}</h3>
                    <p>{action.text}</p>
                  </button>
                ))}
              </div>
              <RateVaroom userId={user?.id || null} />
            </>
          ) : (
            <>
              <section className="hero-card" aria-labelledby="support-heading">
                <HeroArt />
                <div className="hero-text">
                  <h1 id="support-heading">How can we help?</h1>
                  <p className="hero-copy">Search for an answer, or browse the guides by category.</p>
                  <form className="search" id="help-search" role="search" onSubmit={search}>
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
                    <input id="search-input" type="search" placeholder="Try “cancel booking”, “password” or “list a space”" autoComplete="off"
                      aria-label="Search help" aria-controls="search-results" value={query} onChange={(event) => setQuery(event.target.value)}
                      onKeyDown={(event) => { if (event.key === 'Escape') setQuery(''); }} />
                    <button type="submit" aria-label="Open the best match"><span aria-hidden="true">→</span></button>
                  </form>
                  {searching && (
                    <div className="search-results" id="search-results" aria-live="polite">
                      {results.length ? (
                        <>
                          <p className="search-count">{results.length === 1 ? '1 answer' : `${results.length} answers`}</p>
                          <ul>
                            {results.slice(0, 6).map((result) => (
                              <li key={result.id}>
                                <button type="button" onClick={() => { openArticle(result.id); setQuery(''); }}>
                                  <span className="search-result-title">{result.title}</span>
                                  <span className="search-result-topic">{HELP_TOPICS.find((item) => item.id === result.topic)?.title}</span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        </>
                      ) : (
                        <div className="search-empty" id="search-empty">
                          <p>No answer for “{query.trim()}” yet.</p>
                          <button type="button" className="write-button" onClick={() => setFlow('ticket')}>Ask our team</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>

              <div className="help-layout">
                <nav className="cats" aria-label="Help categories">
                  <div className="section-label">Categories</div>
                  {HELP_TOPICS.map((topic) => {
                    const open = openTopic === topic.id;
                    const panelId = `cat-${topic.id}-panel`;
                    return (
                      <div key={topic.id} className={`cat${open ? ' is-open' : ''}`}>
                        <button type="button" className="cat-head" aria-expanded={open} aria-controls={panelId} onClick={() => setOpenTopic(open ? null : topic.id)}>
                          <span>{topic.title}</span><span className="cat-plus" aria-hidden="true">{open ? '−' : '+'}</span>
                        </button>
                        <div className="cat-panel" id={panelId} inert={!open}>
                          <div className="cat-list">
                            {HELP_ARTICLES.filter((item) => item.topic === topic.id).map((item) => (
                              <button key={item.id} type="button" className={`cat-link${item.id === article.id ? ' is-active' : ''}`} aria-current={item.id === article.id ? 'true' : undefined} onClick={() => openArticle(item.id)}>{item.title}</button>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </nav>

                <div>
                  <article className="article-card" id={articleAnchor(article.id)} data-article={article.id} key={article.id} ref={cardRef}>
                    <h2>{article.title}</h2>
                    <div className="article-body">
                      <p className="article-summary">{article.summary}</p>
                      <ol>
                        {article.steps.map((step) => (
                          <li key={step}>{stepParts(step).map((part, index) => (part.bold ? <strong key={index}>{part.text}</strong> : <React.Fragment key={index}>{part.text}</React.Fragment>))}</li>
                        ))}
                      </ol>
                      {article.note && <p className="article-note">{article.note}</p>}
                      {article.link && <a className="article-link" href={article.link.href} target="_blank" rel="noopener noreferrer">{article.link.label} →</a>}
                    </div>
                  </article>
                  <div className="still-help">
                    <span>Still need help?</span>
                    <button type="button" className="write-button" onClick={() => showView('talk')}>Talk to us</button>
                  </div>
                </div>
              </div>
            </>
          )}

          {flow && (
            <SupportDialog
              flow={flow}
              user={{ name, email: user?.email || handoffEmail }}
              initialSubject={enterprise && flow === 'ticket' ? 'Enterprise package enquiry' : ''}
              getAccessToken={getAccessToken}
              onClose={closeDialog}
            />
          )}
        </main>

        <footer>
          <strong><span className="logo"><span className="va">Va</span>Room</span></strong>
          <nav aria-label="Footer navigation">
            <a href="/terms" target="_blank" rel="noopener noreferrer">Terms &amp; Conditions</a>
            <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
            <a href="/terms#prohibited-conduct" target="_blank" rel="noopener noreferrer">Community rules</a>
            <a href="/privacy#cookies" target="_blank" rel="noopener noreferrer">Cookies</a>
          </nav>
          <span>© {new Date().getFullYear()} VaRoom. All rights reserved.</span>
        </footer>
      </div>
    </>
  );
}

// Phones: the hamburger opens the account's sidebar as a drawer (_app mounts it).
SupportPage.phoneMenu = true;
