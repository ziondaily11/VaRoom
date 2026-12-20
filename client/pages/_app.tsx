import type { ReactElement, ReactNode } from 'react';
import type { NextPage } from 'next';
import type { AppProps } from 'next/app';
import Head from 'next/head';
import Router, { useRouter } from 'next/router';
import { useEffect } from 'react';
import AppShell from '../components/shell/AppShell';
import LazyPhoneDrawer from '../components/shell/LazyPhoneDrawer';
import { SidebarDrawerProvider } from '../components/shell/SidebarDrawer';
import LocationCardHost from '../components/maps/LocationCard';
import LazyAddAccountModal from '../components/LazyAddAccountModal';
import LazyBecomeHost from '../components/becomeHost/LazyBecomeHost';
import LazyGoogleOneTap from '../components/auth/LazyGoogleOneTap';
import { getSupabaseClient } from '../lib/supabase/client';
import { AuthProvider, useAuth } from '../lib/auth/AuthProvider';
import { profileStore } from '../lib/auth/session';
import { installDataCacheGlobal } from '../lib/cache/dataCache';
import { getListingFeedCache } from '../lib/listingFeedCache';
import { installAccountActions } from '../lib/account/accountActions';
import { CountsBridge, installCounts } from '../lib/counts/CountsBridge';
import { installAppLinks } from '../lib/navigation/appLinks';
import { applyTheme, LIGHT_WHITE } from '../lib/theme';
import { getAccountLayout, getSessionBoundCachedRole, homeShellHint, usesIconRail, usesTopBar } from '../lib/accountRoleLayout';
import '../styles/admin.css';
import '../styles/spinner.css';
import '../styles/motion.css';
import '../styles/phoneMenu.css';
const { chatsCssHref, chatsThemeCssHref } = require('../lib/chatsCssAssets');

// Create the shared Supabase client before any page renders so pages and
// legacy scripts adopt one instance instead of racing to create their own.
getSupabaseClient();
// Bind the shared profile store (and its profiles write hook) to that client,
// and define the shared caches legacy scripts expect as globals, so pages
// never download the public/js copies.
if (typeof window !== 'undefined') {
  profileStore();
  installDataCacheGlobal();
  getListingFeedCache();
  installAccountActions();
  installCounts();
  installAppLinks({ doc: document, push: (href) => Router.push(href), prefetch: (href) => Router.prefetch(href) });
}

const designTokensStyle = `
  :root {
    /* Global light theme: the one light-mode white (lib/theme.ts LIGHT_WHITE). */
    --va-light: ${LIGHT_WHITE};
    --color-bg: #f7f3ec;
    --color-surface: #fffdfb;
    --color-surface-muted: #f4efe9;
    --color-text: #181513;
    --color-text-muted: #594f47;
    --color-text-inverse: #f8f6f1;
    --color-border: rgba(24, 21, 19, 0.14);
    --color-border-strong: rgba(24, 21, 19, 0.25);
    --color-primary: #bd2337;
    --color-primary-hover: #a5202d;
    --color-cta-primary: #111111;
    --color-cta-primary-hover: #292929;
    --color-cta-secondary-border: #b8b2a7;
    --color-danger: #b42318;
    --color-success: #1a7a59;
    --color-warning: #b75d00;

    /* The one UI typeface, for every in-app page. Defined only here: a page
       that sets its own stack makes the font change as you navigate, so none
       does (test/one-ui-font.test.js). The brand face (Fraunces), the landing
       page's own faces and Property News' editorial faces are the exceptions. */
    --font-body: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --font-display: var(--font-body);
    --font-brand: 'Fraunces', Georgia, serif;
    --font-heading: Georgia, 'Times New Roman', serif;
    --font-size-xs: 0.75rem;
    --font-size-sm: 0.875rem;
    --font-size-md: 1rem;
    --font-size-lg: 1.125rem;
    --font-size-xl: 1.5rem;
    --font-size-2xl: 2rem;
    --font-size-3xl: 2.75rem;

    --space-1: 0.25rem;
    --space-2: 0.5rem;
    --space-3: 0.75rem;
    --space-4: 1rem;
    --space-5: 1.25rem;
    --space-6: 1.5rem;
    --space-8: 2rem;
    --space-10: 2.5rem;
    --space-12: 3rem;
    --space-16: 4rem;

    --radius-sm: 0.5rem;
    --radius-md: 0.75rem;
    --radius-lg: 1rem;
    --radius-xl: 1.5rem;
    --radius-full: 9999px;
    --radius-cta: 4px;

    --shadow-sm: 0 1px 2px rgba(24, 21, 19, 0.06), 0 0 0 1px rgba(24, 21, 19, 0.04);
    --shadow-md: 0 12px 28px rgba(24, 21, 19, 0.12);
    --shadow-lg: 0 24px 56px rgba(24, 21, 19, 0.18);

    --content-max-width: 1200px;
    --page-padding: clamp(1rem, 2.4vw, 2rem);
    --control-height-sm: 2.25rem;
    --control-height-md: 3rem;
    --control-height-lg: 3.5rem;

    --transition-fast: 150ms ease;
    --transition-base: 220ms ease;
    --varoom-font-scale: 0.9;
    --varoom-type-xs: 0.75rem;
    --varoom-type-sm: 0.875rem;
    --varoom-type-body: 1rem;
    --varoom-type-lg: 1.125rem;
    --varoom-type-xl: 1.5rem;
  }

  html {
    font-size: calc(100% * var(--varoom-font-scale));
    transition: font-size 120ms ease;
    scroll-behavior: smooth;
  }

  body {
    margin: 0;
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-body);
    font-size: var(--varoom-type-body);
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }

  html, body, #__next {
    min-height: 100%;
  }

  html, body {
    width: 100%;
    max-width: 100vw;
    overflow-x: hidden;
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  a, button, input, select, textarea {
    font: inherit;
  }

  .auth-control {
    display: block;
    width: 100%;
    height: 52px !important;
    min-height: 52px !important;
    padding: 0 var(--space-4) 0 44px !important;
    border-radius: 10px !important;
    border: 1px solid rgba(255, 255, 255, 0.1) !important;
    background: #0f0d0d !important;
    color: #f5efec !important;
    box-shadow: none;
    transition: border-color var(--transition-base), box-shadow var(--transition-base), background-color var(--transition-base);
  }

  .auth-control::placeholder {
    color: rgba(245, 239, 236, 0.58) !important;
    opacity: 0.8;
  }

  .auth-control:focus {
    border-color: rgba(221, 227, 214, 0.45) !important;
    outline: none;
  }

  .auth-control:focus-visible {
    outline: none;
    box-shadow: none;
  }

  .auth-control[aria-invalid='true'] {
    border-color: #efb6ae !important;
  }

  .auth-control--trailing-icon {
    padding-right: 44px !important;
  }

  .auth-consent-checkbox {
    appearance: auto !important;
    display: block;
    width: 16px !important;
    height: 16px !important;
    min-height: 16px !important;
    flex: 0 0 16px;
    margin: 2px 0 0 !important;
    padding: 0 !important;
    border-radius: 3px !important;
    accent-color: #f0e5d9;
  }

  .auth-consent {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    line-height: 1.5;
  }

  .auth-consent-copy {
    display: block;
    min-width: 0;
  }

  button:focus-visible,
  .landing-cta:focus-visible,
  .va-button:focus-visible,
  a:focus-visible {
    outline: 2px solid rgba(189, 35, 55, 0.38);
    outline-offset: 2px;
  }

  /* Landing page CTA buttons — strictly preserve vintage editorial styling */
  .landing-cta,
  .landing-cta-secondary {
    align-items: center;
    border-radius: var(--radius-cta) !important;
    cursor: pointer;
    display: inline-flex;
    font-weight: 600;
    justify-content: center;
    min-height: 44px;
    padding-bottom: 0 !important;
    padding-top: 0 !important;
    text-decoration: none;
    transition: background-color 180ms ease, border-color 180ms ease, color 180ms ease;
  }

  .landing-cta:not(.landing-cta-secondary),
  .landing-cta-primary {
    background: #111111 !important;
    border: 1px solid #111111 !important;
    box-shadow: none !important;
    color: #ffffff !important;
  }

  .landing-cta-secondary {
    background: transparent !important;
    border: 1px solid #b8b2a7 !important;
    box-shadow: none !important;
    color: #171717 !important;
  }

  .landing-cta:not(.landing-cta-secondary):hover:not(:disabled):not([aria-disabled='true']),
  .landing-cta-primary:hover:not(:disabled):not([aria-disabled='true']) {
    background: #292929 !important;
    border-color: #292929 !important;
    color: #ffffff !important;
  }

  .landing-cta-secondary:hover:not(:disabled):not([aria-disabled='true']) {
    background: #f3f1ed !important;
    color: #171717 !important;
  }

  /* Platform UI action buttons */
  .va-button {
    align-items: center;
    border-radius: var(--radius-cta) !important;
    cursor: pointer;
    display: inline-flex;
    font-weight: 600;
    justify-content: center;
    min-height: 44px;
    padding-bottom: 0 !important;
    padding-top: 0 !important;
    text-decoration: none;
    transition: background-color 180ms ease, border-color 180ms ease, color 180ms ease;
  }

  .va-button-primary,
  .va-button[data-variant='primary'] {
    background: #111111 !important;
    border: 1px solid #111111 !important;
    box-shadow: none !important;
    color: #ffffff !important;
  }

  .va-button-secondary,
  .va-button[data-variant='secondary'] {
    background: transparent !important;
    border: 1px solid var(--color-cta-secondary-border) !important;
    box-shadow: none !important;
    color: #171717 !important;
  }

  .va-button-primary:hover:not(:disabled):not([aria-disabled='true']),
  .va-button[data-variant='primary']:hover:not(:disabled):not([aria-disabled='true']) {
    background: #292929 !important;
    border-color: #292929 !important;
    color: #ffffff !important;
  }

  .va-button-secondary:hover:not(:disabled):not([aria-disabled='true']),
  .va-button[data-variant='secondary']:hover:not(:disabled):not([aria-disabled='true']) {
    background: #f3f1ed !important;
    color: #171717 !important;
  }

  /* Global dark-mode button high contrast overrides */
  html[data-theme="dark"] .va-button-primary,
  html[data-theme="dark"] .va-button[data-variant='primary'] {
    background: #EFF3F4 !important;
    border: 1px solid #EFF3F4 !important;
    color: #0F1419 !important;
  }

  html[data-theme="dark"] .va-button-primary:hover:not(:disabled):not([aria-disabled='true']),
  html[data-theme="dark"] .va-button[data-variant='primary']:hover:not(:disabled):not([aria-disabled='true']) {
    background: #D7DBDC !important;
    border-color: #D7DBDC !important;
    color: #0F1419 !important;
  }

  html[data-theme="dark"] .va-button-secondary,
  html[data-theme="dark"] .va-button[data-variant='secondary'] {
    background: transparent !important;
    border: 1px solid rgba(255, 255, 255, 0.22) !important;
    color: #E7E9EA !important;
  }

  html[data-theme="dark"] .va-button-secondary:hover:not(:disabled):not([aria-disabled='true']),
  html[data-theme="dark"] .va-button[data-variant='secondary']:hover:not(:disabled):not([aria-disabled='true']) {
    background: rgba(255, 255, 255, 0.08) !important;
    color: #FFFFFF !important;
  }

  .va-button:focus-visible,
  .landing-cta:focus-visible,
  .landing-cta-secondary:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }

  .va-button--large,
  .landing-cta-large {
    min-height: 50px;
  }

  .va-button--compact,
  .landing-cta-compact {
    min-height: 40px;
  }

  .va-button:disabled,
  .landing-cta:disabled,
  .landing-cta-secondary:disabled,
  .va-button[aria-disabled='true'],
  .landing-cta[aria-disabled='true'],
  .landing-cta-secondary[aria-disabled='true'] {
    cursor: not-allowed !important;
    opacity: 0.55 !important;
  }

  @media (prefers-reduced-motion: reduce) {
    .va-button,
    .landing-cta,
    .landing-cta-secondary {
      transition: none;
    }
  }

  html[data-theme="dark"] {
    --color-bg: #000000;
    --color-surface: #000000;
    --color-surface-muted: #000000;
    --color-text: #E7E9EA;
    --color-text-muted: #71767b;
    --color-text-inverse: #000000;
    --color-border: rgba(255, 255, 255, 0.12);
    --color-border-strong: rgba(255, 255, 255, 0.22);
    --color-primary: #e0425e;
    --color-primary-hover: #ff6b81;
    --color-cta-primary: #EFF3F4;
    --color-cta-primary-hover: #D7DBDC;
    --color-cta-secondary-border: rgba(255, 255, 255, 0.22);
    --color-danger: #ff7186;
    --color-success: #4cc38a;
    --color-warning: #e0a23b;
    --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.5);
    --shadow-md: 0 8px 24px rgba(0, 0, 0, 0.7);
    --shadow-lg: 0 24px 56px rgba(0, 0, 0, 0.85);
  }

  html[data-theme="dark"], html[data-theme="dark"] body, html[data-theme="dark"] #__next {
    background: #000000;
  }

  /* Global light theme: pages with modes use the one light white; forced-light pages (data-theme-fixed) keep their own. */
  html[data-theme="light"]:not([data-theme-fixed]) {
    --color-bg: var(--va-light);
    --color-surface: var(--va-light);
  }

  html[data-theme="light"]:not([data-theme-fixed]), html[data-theme="light"]:not([data-theme-fixed]) body {
    background: var(--va-light);
  }
`;

const fontSizeScript = `
  (function () {
    try {
      // Small unless another size was chosen (a saved 'default' was the old full size: Small now).
      var scales = { xsmall: '0.85', small: '0.9', medium: '1', large: '1.1', xlarge: '1.2' };
      var apply = function (choice) {
        var key = Object.prototype.hasOwnProperty.call(scales, choice) ? choice : 'small';
        document.documentElement.style.setProperty('--varoom-font-scale', scales[key]);
        document.documentElement.setAttribute('data-font-size', key);
      };
      apply(localStorage.getItem('varoom_font_size'));
      // Changed in another tab: every open VaRoom tab follows.
      window.addEventListener('storage', function (event) {
        if (event.key === 'varoom_font_size') apply(event.newValue);
      });
    } catch (error) {
      document.documentElement.style.setProperty('--varoom-font-scale', '0.9');
      document.documentElement.setAttribute('data-font-size', 'small');
    }
  })();
`;

type AppPage = NextPage & {
  /** Replaces the account shell (full-screen pages, or a fixed shell variant). */
  getLayout?: (page: ReactElement) => ReactNode;
  /** Full-screen pages outside the shell whose phone hamburger opens the sidebar drawer. */
  phoneMenu?: boolean;
};

type ShellRole = 'host' | 'client' | null;

// Role comes from the verified session and its profile (AuthProvider), never
// from page-level hints, so the layout choice cannot follow another account.
// Shell routes always render AppShell, whose structure does not change when
// the role resolves, so the page is mounted once.
function AccountLayout({ Component, pageProps }: { Component: AppPage; pageProps: AppProps['pageProps'] }) {
  const router = useRouter();
  const { status, session, profile } = useAuth();
  const role: ShellRole = getSessionBoundCachedRole(session, profile);
  const path = router.pathname || '';
  const asPath = router.asPath || '';
  // Until the role is known, a home route draws its own shell (sidebar and
  // rails) rather than an empty frame; signed-out visitors get no shell.
  const shownRole: ShellRole = role || (status === 'signed-out' ? null : homeShellHint(path));
  const accountLayout = getAccountLayout(path, asPath, shownRole);
  const isShellRoute = getAccountLayout(path, asPath, 'host') !== 'none';
  const pageElement = <Component {...pageProps} />;

  let layout: ReactNode = pageElement;
  if (Component.getLayout) layout = Component.getLayout(pageElement);
  // The rail and the top bar are classes on the same AppShell, so the sidebar
  // is not remounted when moving between them and full-sidebar routes.
  else if (isShellRoute) layout = <AppShell variant={accountLayout === 'none' ? null : accountLayout} rail={usesIconRail(path, asPath)} topBar={usesTopBar(path, asPath)}>{pageElement}</AppShell>;

  return (
    <>
      {layout}
      {Component.phoneMenu && <LazyPhoneDrawer />}
      {/* "View on Map" opens the location over the current page (?map=…). */}
      <LocationCardHost />
    </>
  );
}

export default function App({ Component, pageProps }: AppProps) {
  const router = useRouter();
  const path = router.pathname || '';
  const isChatsRoute = path === '/chats' || path === '/elie';
  // The landing page is always light and is the first page a visitor loads:
  // it only fetches the dark theme ahead (cached for the next page) instead
  // of holding up its first paint on it.
  const isLanding = path === '/';

  // Theme rules live in lib/theme.ts (also used by _document's pre-paint
  // script). Apply the target route's theme as navigation starts, before the
  // new page paints; applyTheme only writes when the value changes.
  useEffect(() => {
    applyTheme(Router.asPath || Router.pathname || '/');
    const onStart = (url: string) => applyTheme(url);
    const onSettled = () => applyTheme(Router.asPath || '/');
    Router.events.on('routeChangeStart', onStart);
    Router.events.on('routeChangeComplete', onSettled);
    Router.events.on('routeChangeError', onSettled);
    return () => {
      Router.events.off('routeChangeStart', onStart);
      Router.events.off('routeChangeComplete', onSettled);
      Router.events.off('routeChangeError', onSettled);
    };
  }, []);

  return (
    <AuthProvider>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon/favicon.ico" sizes="any" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon/favicon-32_1.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/favicon/favicon-16.png" />
        <link rel="apple-touch-icon" sizes="180x180" href="/favicon/favicon-180.png" />
        {/* One dark-theme file on every route (the long-cached copy), so entering
            Chats does not reload it; other pages fetch Chats' own stylesheet ahead
            of time, so the first visit to Chats finds it cached. */}
        <link rel={isLanding ? 'prefetch' : 'stylesheet'} href={chatsThemeCssHref} as={isLanding ? 'style' : undefined} />
        {!isChatsRoute && !isLanding && <link rel="prefetch" href={chatsCssHref} as="style" />}
        <style dangerouslySetInnerHTML={{ __html: designTokensStyle }} />
        <script dangerouslySetInnerHTML={{ __html: fontSizeScript }} />
      </Head>
      <CountsBridge />
      <SidebarDrawerProvider>
        <AccountLayout Component={Component as AppPage} pageProps={pageProps} />
      </SidebarDrawerProvider>
      <LazyAddAccountModal />
      <LazyBecomeHost />
      <LazyGoogleOneTap />
    </AuthProvider>
  );
}
