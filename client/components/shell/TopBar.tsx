import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useCounts } from '../../lib/counts/countsStore';
import { clientActiveNav, hostActiveNav, sideOfPage } from '../../lib/navigation/activeNav';
import { isModifiedClick } from '../../lib/navigation/clicks';
import { newTabProps } from '../../lib/navigation/newTab';
import { BECOME_HOST_HREF } from '../../lib/becomeHost/becomeHost';
import { PICKER_TILES } from '../../lib/marketplace/categoryTiles';
import { marketplaceHref } from '../../lib/marketplace/drilldown';
import { DEFAULT_SIDE, otherSide, SIDES } from '../../lib/marketplace/sides';
import { clientInitialIdentity, HOST_FALLBACK_IDENTITY, hostInitialIdentity } from '../../lib/shell/shellIdentity';
import { personAvatarUrl } from '../resolveStoredPhotoUrl';
import { useShellIdentity } from './useShellChrome';
import AccountMenuList from './AccountMenuList';

// The top bar on Stays and Properties for signed-in people, laptops and up
// (accountRoleLayout.usesTopBar): it stands in for the sidebar so the listings
// get the whole width. The other side opens a menu of its categories; what has
// no room here (Profile, My Listings, Premium, switching accounts) is in the
// avatar's menu. Clients get the same bar without the host's pages, but keep
// List a space, which makes them a host. Phones keep the sidebar drawer.

type Menu = 'side' | 'account' | null;

const Icon = ({ children }: { children: React.ReactNode }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const Badge = ({ count }: { count: number }) => (count > 0 ? <span className="va-topbar-badge">{count > 99 ? '99+' : count}</span> : null);

export default function TopBar({ variant }: { variant: 'host' | 'client' }) {
  const router = useRouter();
  const host = variant === 'host';
  const { user, hasMounted } = useShellIdentity(host ? hostInitialIdentity() : clientInitialIdentity(), host ? HOST_FALLBACK_IDENTITY : clientInitialIdentity());
  const counts = useCounts();
  const [open, setOpen] = useState<Menu>(null);
  const sideRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);

  const active = host ? hostActiveNav(router.pathname, router.asPath, '') : clientActiveNav(router.pathname, router.asPath);
  const other = otherSide(sideOfPage(router.pathname, router.asPath) || DEFAULT_SIDE);
  const home = host ? '/host-home' : '/client-home';
  const pages = host
    ? [{ key: 'calendar', href: '/calendar', label: 'Calendar' }, { key: 'bookings', href: '/bookings', label: 'Bookings' }, { key: 'analytics', href: '/analytics', label: 'Analytics' }]
    : [{ key: 'bookings', href: '/bookings', label: 'Bookings' }];

  // A menu closes on a new page, a click outside it, or Escape.
  useEffect(() => { setOpen(null); }, [router.asPath]);
  useEffect(() => {
    if (!open) return undefined;
    const box = open === 'side' ? sideRef : accountRef;
    const onPointer = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(null); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(null); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = (menu: Menu) => setOpen((current) => (current === menu ? null : menu));
  const go = (event: React.MouseEvent, path: string) => {
    if (isModifiedClick(event)) return;
    event.preventDefault();
    setOpen(null);
    void router.push(path);
  };
  const close = () => setOpen(null);

  const supabaseClient = typeof window !== 'undefined' ? window.supabaseClient : null;
  const avatar = hasMounted && user ? personAvatarUrl(user.avatar_url, variant, supabaseClient) : null;
  const name = user?.full_name || (host ? 'VaRoom Host' : 'VaRoom Member');
  const handle = user?.username ? `@${user.username.replace(/^@/, '')}` : user?.email || '';
  const accountLinks = [
    { href: '/profile', label: 'Profile' },
    ...(host ? [{ href: '/host-home?view=my-listings', label: 'My Listings' }, { href: '/pricing', label: 'Premium' }] : []),
  ];

  return (
    <header className="va-topbar">
      <Link href={home} className="logo va-topbar-logo" aria-label="VaRoom home">
        <span className="va">Va</span>
        <span className="room">Room</span>
      </Link>

      <nav className="va-topbar-nav" aria-label={host ? 'Host navigation' : 'Client navigation'}>
        <Link href={home} className="va-topbar-link" aria-current={active === 'home' ? 'page' : undefined}>Home</Link>
        <div className="va-topbar-drop" ref={sideRef}>
          <button type="button" className="va-topbar-link" aria-haspopup="true" aria-expanded={open === 'side'} onClick={() => toggle('side')}>
            {SIDES[other].label}
            <svg className="va-topbar-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          {open === 'side' && (
            <div className="va-topbar-menu va-topbar-sides" role="menu" aria-label={SIDES[other].label}>
              {PICKER_TILES[other].map((tile) => (
                <Link key={tile.value} href={marketplaceHref(tile.category, tile.path, {}, other)} className="va-topbar-side-item" role="menuitem" onClick={close}>
                  <img src={tile.image} alt="" loading="lazy" decoding="async" />
                  {tile.value === 'all' ? `All ${SIDES[other].label.toLowerCase()}` : tile.label}
                </Link>
              ))}
            </div>
          )}
        </div>
        <span className="va-topbar-rule" aria-hidden="true" />
        {pages.map((page) => (
          <Link key={page.key} href={page.href} className="va-topbar-link" aria-current={active === page.key ? 'page' : undefined}>{page.label}</Link>
        ))}
      </nav>

      <div className="va-topbar-actions">
        <Link href={host ? '/list' : BECOME_HOST_HREF} className="va-topbar-cta" aria-label="List a space" title="List a space">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          <span>List a space</span>
        </Link>
        <div className="va-topbar-drop" ref={accountRef}>
          <button type="button" className="va-topbar-avatar" aria-label="Account" title="Account" aria-haspopup="true" aria-expanded={open === 'account'} onClick={() => toggle('account')}>
            {avatar ? <img src={avatar} alt="" /> : (name.trim().charAt(0) || '?').toUpperCase()}
          </button>
          {open === 'account' && (
            <div className="account-menu va-topbar-menu va-topbar-account" role="menu" aria-label="Account menu">
              <AccountMenuList
                current={{ id: user?.id || null, name, handle, avatar, verified: user?.verified }}
                logoutLabel={user?.username ? `Log out @${user.username.replace(/^@/, '')}` : 'Log out'}
                ids={false}
                onNav={go}
                onClose={close}
              >
                {accountLinks.map((link) => (
                  <a key={link.href} href={link.href} className="account-menu-action" onClick={(event) => go(event, link.href)}>{link.label}</a>
                ))}
                <div className="account-menu-divider" />
              </AccountMenuList>
            </div>
          )}
        </div>
        <Link href="/settings" className="va-topbar-icon" aria-label="Settings" title="Settings">
          <Icon><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></Icon>
        </Link>
        <Link href="/notifications" className="va-topbar-icon" aria-label={`Notifications${counts.notifications ? ` (${counts.notifications} unread)` : ''}`} title="Notifications">
          <Icon><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></Icon>
          <Badge count={counts.notifications} />
        </Link>
        <Link href="/chats" className="va-topbar-icon" aria-label={`Chats${counts.chats ? ` (${counts.chats} unread)` : ''}`} title="Chats">
          <Icon><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 6.5 8.5 6.5 8.5-6.5" /></Icon>
          <Badge count={counts.chats} />
        </Link>
        <a href="/support" {...newTabProps('/support')} className="va-topbar-icon" aria-label="Help & Support" title="Help & Support">
          <Icon><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 0 1 4.9.8c0 1.6-2.4 1.9-2.4 3.5" /><path d="M12 17.2v.1" /></Icon>
        </a>
      </div>
    </header>
  );
}
