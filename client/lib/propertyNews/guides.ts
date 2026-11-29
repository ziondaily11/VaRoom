// VaRoom Guides: four evergreen articles that live in Property News. These
// cards ship with the front page; the article text is in guideArticles.ts and
// reaches only the guide pages (built at deploy). Photos are free-licence
// Unsplash / Pexels images in public/assets/guides, 1600x1067 WebP.

export interface GuidePhoto {
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
  credit: string;
}

export interface Guide {
  slug: string;
  title: string;
  kicker: string;
  summary: string;
  audience: string;
  /** When the text was last checked, YYYY-MM-DD. */
  reviewed: string;
  hero: GuidePhoto;
  support: GuidePhoto;
}

const photo = (slug: string, role: 'hero' | 'support', alt: string, caption: string, credit: string): GuidePhoto => (
  { src: `/assets/guides/${slug}-${role}.webp`, width: 1600, height: 1067, alt, caption, credit }
);

export const GUIDES: Guide[] = [
  {
    slug: 'spot-rental-scams',
    title: 'How to Spot a Rental Scam in Kenya Before You Pay a Shilling',
    kicker: 'Renting safely',
    summary: 'Viewing fees, deposits before viewing and landlords who are always abroad: the scams that cost renters every week, the warning signs, and the four habits that stop almost all of them.',
    audience: 'Renters and home seekers',
    reviewed: '2026-11-29',
    hero: photo('spot-rental-scams', 'hero', 'A hand holding a smartphone in Nairobi, with apartment blocks blurred behind', 'Check who receives the money before you send it.', 'Mwabonje Ringa / Pexels'),
    support: photo('spot-rental-scams', 'support', 'A modern residential apartment block in Nairobi against a clear sky', 'A real house has a real address you can visit.', 'Cytonn Photography / Unsplash'),
  },
  {
    slug: 'host-playbook',
    title: "Turning Your Property Into a Business: A Kenyan Host's Playbook",
    kicker: 'For hosts',
    summary: 'Short stays or long lets, pricing you can defend, listings that sell, guests who come back, and the paperwork that protects it all: how to run a property like a business.',
    audience: 'Hosts and landlords',
    reviewed: '2026-11-29',
    hero: photo('host-playbook', 'hero', 'A bright, tidy furnished living room with grey sofas, a wooden coffee table and a wall-mounted television', 'Your photos are your shop window.', 'Cytonn Photography / Unsplash'),
    support: photo('host-playbook', 'support', 'A guest bedroom with a made double bed, folded towels, pendant lights and a large window', 'Fresh linen and small touches earn repeat guests.', 'Cytonn Photography / Unsplash'),
  },
  {
    slug: 'buying-land-due-diligence',
    title: 'Buying Land in Kenya: The Due-Diligence Checklist',
    kicker: 'Buying land',
    summary: 'The official search, the surveyor, the consents and the advocate: every check that protects your savings when you buy land in Kenya, and why each one matters.',
    audience: 'Land buyers and investors',
    reviewed: '2026-11-29',
    hero: photo('buying-land-due-diligence', 'hero', 'Open grassland marked out into new development plots along access roads at Konza, Kenya', 'Make sure the land on the ground matches the land on paper.', 'Alphonse Oudia / Unsplash'),
    support: photo('buying-land-due-diligence', 'support', 'Aerial view of a construction site at Konza, Machakos County, with a truck on a curving dirt road', 'Check boundaries, access and zoning before you build.', 'Stanley Kissinger / Pexels'),
  },
  {
    slug: 'tenant-landlord-rights',
    title: 'Renting in Kenya: Your Rights and Duties as a Tenant and Landlord',
    kicker: 'Renting',
    summary: 'Agreements, rent, deposits, repairs, notice and what a landlord must never do: the essentials both sides of a Kenyan tenancy should know before a dispute starts.',
    audience: 'Tenants and landlords',
    reviewed: '2026-11-29',
    hero: photo('tenant-landlord-rights', 'hero', "Residential apartment blocks in Nairobi with the city's skyline behind them", 'Both sides of a tenancy have rights and duties.', 'Seth Salimo / Unsplash'),
    support: photo('tenant-landlord-rights', 'support', 'Two people shaking hands in an office', 'Agree the terms in writing before you shake on it.', 'Cytonn Photography / Unsplash'),
  },
];

export const guideHref = (slug: string): string => `/property-news/guides/${slug}`;

export const findGuide = (slug: string): Guide | undefined => GUIDES.find((guide) => guide.slug === slug);

/** Minutes to read, at 200 words a minute. */
export const readingMinutes = (text: string): number => Math.max(1, Math.ceil(text.trim().split(/\s+/).length / 200));

/** "2026-11-29" → "November 2026" (fixed time zone, so server and browser agree). */
export const formatReviewed = (date: string): string =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Africa/Nairobi' });
