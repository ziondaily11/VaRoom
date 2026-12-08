import Head from 'next/head';
import { BRAND_FONT_HREF } from '../lib/brandFont';

/**
 * Loads the brand face (Fraunces, the "VaRoom" logo and display headings).
 *
 * Every page renders this same component, so the links carry the same href
 * and the same <Head> keys everywhere: Next.js then leaves them in place
 * across a client-side navigation instead of removing one page's font
 * stylesheet and adding the next page's, which repainted the logo in the
 * fallback serif mid-navigation. The app shell renders it for the routes it
 * holds, so only pages outside the shell need it themselves.
 *
 * The one UI typeface is a CSS token (--font-body in pages/_app.tsx) and needs
 * no download. Property News keeps its own editorial faces.
 */
export default function BrandFont() {
  return (
    <Head>
      <link rel="preconnect" href="https://fonts.googleapis.com" key="brand-font-preconnect" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" key="brand-font-preconnect-static" />
      <link rel="stylesheet" href={BRAND_FONT_HREF} key="brand-font" />
    </Head>
  );
}
