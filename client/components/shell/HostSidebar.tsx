import React, { useCallback, useState } from 'react';
import { useRouter } from 'next/router';
import { isModifiedClick } from '../../lib/navigation/clicks';
import { opensInNewTab, newTabProps } from '../../lib/navigation/newTab';
import { HOST_MORE_ITEMS, hostActiveNav } from '../../lib/navigation/activeNav';
import { useCounts } from '../../lib/counts/countsStore';
import { useLinkedAccounts, type LinkedAccount } from '../../lib/account/accountActions';
import { logout, openAddAccountModal, switchToAccount, useShellChrome, useShellIdentity } from './useShellChrome';
import { HOST_FALLBACK_IDENTITY, hostInitialIdentity } from '../../lib/shell/shellIdentity';
import { personAvatarUrl, resolveAvatarUrl } from '../resolveStoredPhotoUrl';
import type { HostStartPage } from '../../lib/navigation/startPage';
import { PinIcon, PinnableRow, StartPageMenu, StartPageToast, useStartPage, type MenuRequest } from './StartPagePin';
import { MarkedText, VerifiedBadge } from '../ui/VerifiedMarks';

// The host sidebar (formerly components/SharedHostSidebar.jsx). Markup, ids
// and classes are unchanged; identity, counts, linked accounts, menus and the
// mobile drawer come from shared hooks and stores.

function getInitial(name?: string | null): string {
  const str = String(name || '').trim();
  return str ? str.charAt(0).toUpperCase() : '?';
}

/** The More items: a popup on laptops and desktops, listed in full in the phone drawer. */
const HOST_MORE: Array<{ key: string; href: HostStartPage; label: string; icon: React.ReactNode }> = [
  { key: 'analytics', href: '/analytics', label: 'Analytics', icon: <><path d="M4 19V10M11 19V5M18 19v-7" /><path d="M3 19h18" /></> },
  {
    key: 'settings', href: '/settings', label: 'Settings',
    icon: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>,
  },
  { key: 'support', href: '/support', label: 'Help & Support', icon: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 0 1 4.9.8c0 1.6-2.4 1.9-2.4 3.5" /><path d="M12 17.2v.1" /></> },
  { key: 'upgrade', href: '/pricing', label: 'Premium', icon: <><path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" /><path d="m19 16 .7 1.8L21.5 18l-1.8.7L19 20.5l-.7-1.8-1.8-.7L19 16Z" /></> },
];

export default function HostSidebar({ activeNav: explicitActiveNav, rail = false }: { activeNav?: string; rail?: boolean }) {
  const router = useRouter();
  // In the icon-only rail the labels are hidden, so each item gets a tooltip.
  const tip = (label: string) => (rail ? label : undefined);
  const { user, hasMounted } = useShellIdentity(hostInitialIdentity(), HOST_FALLBACK_IDENTITY);
  // Shared counts store (one realtime channel for the app); no sidebar polling.
  const unreadCount = useCounts().notifications;
  const linkedAccounts = useLinkedAccounts();
  const {
    moreOpen, setMoreOpen,
    accountOpen, setAccountOpen,
    mobileOpen, setMobileOpen, closeMobile,
    moreBtnRef, moreMenuRef, identityBtnRef, accountMenuRef,
  } = useShellChrome();
  // The start page: pinned from a row's pin, its right-click menu or a long press.
  const startPage = useStartPage();
  const [pinMenu, setPinMenu] = useState<MenuRequest | null>(null);
  const closePinMenu = useCallback(() => setPinMenu(null), []);
  const openPinMenu = useCallback((request: MenuRequest) => {
    setMoreOpen(false);
    setAccountOpen(false);
    setPinMenu(request);
  }, [setMoreOpen, setAccountOpen]);

  // Compute active navigation item from router or explicit prop
  const currentPath = router.pathname || '';
  const currentView = hasMounted ? router.query?.view || '' : '';

  const activeNav: string = explicitActiveNav || hostActiveNav(currentPath, router.asPath || '', currentView);

  const isMoreActive = HOST_MORE_ITEMS.includes(activeNav);

  // Navigation handlers
  const handleNav = (e: React.MouseEvent | React.KeyboardEvent, path: string, viewName?: string) => {
    // Ctrl/Cmd/Shift/middle-clicks keep the browser's default (new tab/window),
    // as do Help & Support and the legal pages, which always open in a new tab.
    if (isModifiedClick(e)) return;
    if (opensInNewTab(path)) {
      closeMobile();
      setMoreOpen(false);
      return;
    }
    e.preventDefault();
    closeMobile();
    setMoreOpen(false);

    if (viewName) {
      if (router.pathname === '/host-home') {
        // Host home follows ?view= (no reload).
        router.push(`/host-home?view=${viewName}`, undefined, { shallow: true });
        return;
      }
      router.push(`/host-home?view=${viewName}`);
      return;
    }

    if (path === '/host-home' && router.pathname === '/host-home' && !router.query.view) {
      const dashMain = document.querySelector<HTMLElement>('.dash-main');
      if (dashMain) dashMain.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    router.push(path);
  };

  // Shared logout: clears this account's private data, signs out, informs
  // other tabs and goes to the login panel.
  const handleLogout = async () => {
    try { sessionStorage.removeItem('varoom_user_role'); } catch { /* storage unavailable */ }
    await logout();
  };

  const handleSwitchAccount = (targetAcct: LinkedAccount) => {
    if (targetAcct) void switchToAccount(targetAcct.id);
  };

  const handleAddAccount = () => {
    setAccountOpen(false);
    openAddAccountModal();
  };

  const supabaseClient = typeof window !== 'undefined' ? window.supabaseClient : null;
  const userAvatarUrl = user ? resolveAvatarUrl(user.avatar_url, supabaseClient) : null;
  const displayName = user?.full_name || 'VaRoom Host';
  const displayUsername = user?.username ? `@${user.username}` : (user?.email || '');

  return (
    <>
      <div
        id="sidebar-backdrop"
        className={`sidebar-backdrop ${mobileOpen ? 'show' : ''}`}
        onClick={closeMobile}
        aria-hidden="true"
      />

      <aside
        className={`sidebar ${mobileOpen ? 'mobile-open' : ''}`}
        id="host-sidebar"
        aria-label="Host navigation"
      >
        <a
          href="/host-home"
          className="logo"
          title={tip('VaRoom home')}
          id="bookings-home-logo"
          onClick={(e) => handleNav(e, '/host-home')}
        >
          <span className="va">Va</span>
          <span className="room">Room</span>
        </a>

        {/* Primary nav group */}
        <nav className="nav-group">
          <PinnableRow page="/host-home" label="Home" href="/host-home" state={startPage} onMenu={openPinMenu}>
            <a
              href="/host-home"
              className={`nav-item ${activeNav === 'home' ? 'active' : ''}`}
              data-nav="home"
              title={tip('Home')}
              id="bookings-home-link"
              onClick={(e) => handleNav(e, '/host-home')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 11.5 12 4l9 7.5" />
                <path d="M5.5 10v9a1 1 0 0 1 1 1H9v-4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v4h2.5a1 1 0 0 1 1-1v-9" />
              </svg>
              Home
            </a>
          </PinnableRow>
          <PinnableRow page="/marketplace" label="Marketplace" href="/marketplace" state={startPage} onMenu={openPinMenu}>
            <a
              href="/marketplace"
              className={`nav-item ${activeNav === 'marketplace' ? 'active' : ''}`}
              data-nav="marketplace"
              title={tip('Marketplace')}
              onClick={(e) => handleNav(e, '/marketplace')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="m15 9-2 6-6 2 2-6 6-2Z" />
              </svg>
              Marketplace
            </a>
          </PinnableRow>
        </nav>

        {/* My activity nav group */}
        <nav className="nav-group">
          <p className="nav-label">My activity</p>
          <PinnableRow page="/bookings" label="Bookings" href="/bookings" state={startPage} onMenu={openPinMenu}>
            <a
              href="/bookings"
              className={`nav-item ${activeNav === 'bookings' ? 'active' : ''}`}
              title={tip('Bookings')}
              onClick={(e) => handleNav(e, '/bookings')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3.5" y="5" width="17" height="16" rx="2" />
                <path d="M8 3v4M16 3v4M3.5 10h17" />
              </svg>
              Bookings
            </a>
          </PinnableRow>
          <PinnableRow page="/calendar" label="Calendar" href="/calendar" state={startPage} onMenu={openPinMenu}>
            <a
              href="/calendar"
              className={`nav-item ${activeNav === 'calendar' ? 'active' : ''}`}
              title={tip('Calendar')}
              onClick={(e) => handleNav(e, '/calendar')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3.5" y="5" width="17" height="16" rx="2" />
                <path d="M8 3v4M16 3v4M3.5 10h17" />
                <path d="M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01" />
              </svg>
              Calendar
            </a>
          </PinnableRow>
          <PinnableRow page="/chats" label="Chats" href="/chats" state={startPage} onMenu={openPinMenu}>
            <a
              href="/chats"
              className={`nav-item ${activeNav === 'chats' ? 'active' : ''}`}
              title={tip('Chats')}
              onClick={(e) => handleNav(e, '/chats')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
              </svg>
              Chats
            </a>
          </PinnableRow>
          <PinnableRow page="/notifications" label="Notifications" href="/notifications" state={startPage} onMenu={openPinMenu}>
            <a
              href="/notifications"
              className={`nav-item ${activeNav === 'notifications' ? 'active' : ''}`}
              data-nav="notifications"
              title={tip('Notifications')}
              id="notif-nav-item"
              onClick={(e) => handleNav(e, '/notifications')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
              Notifications
              {unreadCount > 0 && (
                <span className="notif-nav-badge" id="notif-nav-badge">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </a>
          </PinnableRow>
        </nav>

        {/* Host nav group */}
        <nav className="nav-group">
          <p className="nav-label">Host</p>
          <a
            href="/list"
            className={`list-space-btn${activeNav === 'list' ? ' active' : ''}`}
            aria-current={activeNav === 'list' ? 'page' : undefined}
            title={tip('List a space')}
            onClick={(e) => handleNav(e, '/list')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            List a space
          </a>
          <PinnableRow page="/host-home?view=my-listings" label="My Listings" href="/host-home?view=my-listings" state={startPage} onMenu={openPinMenu}>
            <div
              className={`nav-item ${activeNav === 'my-listings' ? 'active' : ''}`}
              data-nav="my-listings"
              title={tip('My Listings')}
              role="button"
              tabIndex={0}
              onClick={(e) => handleNav(e, '/host-home', 'my-listings')}
              onKeyDown={(e) => e.key === 'Enter' && handleNav(e, '/host-home', 'my-listings')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3.5" y="4" width="17" height="16" rx="2" />
                <path d="M7.5 9h9M7.5 13h9M7.5 17h5" />
              </svg>
              My Listings
            </div>
          </PinnableRow>
          <PinnableRow page="/profile" label="Profile" href="/profile" state={startPage} onMenu={openPinMenu}>
            <a
              href="/profile"
              className={`nav-item ${activeNav === 'profile' ? 'active' : ''}`}
              id="host-profile-nav-link"
              title={tip('Profile')}
              onClick={(e) => handleNav(e, '/profile')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21c0-4 3.5-7 8-7s8 3 8 7" />
              </svg>
              Profile
            </a>
          </PinnableRow>
        </nav>

        {/* Phones: the More items listed in full (the drawer has room; no popup). */}
        <nav className="nav-group more-inline" aria-label="More">
          {HOST_MORE.map((item) => (
            <PinnableRow key={item.key} page={item.href} label={item.label} href={item.href} state={startPage} onMenu={openPinMenu}>
              <a
                href={item.href}
                {...newTabProps(item.href)}
                className={`nav-item ${activeNav === item.key ? 'active' : ''}`}
                onClick={(e) => handleNav(e, item.href)}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {item.icon}
                </svg>
                {item.label}
              </a>
            </PinnableRow>
          ))}
        </nav>

        {/* More menu popup (fixed-position, opened upward; laptops and desktops) */}
        <div
          id="more-menu"
          ref={moreMenuRef}
          className="account-menu"
          role="menu"
          aria-label="More options"
          hidden={!moreOpen}
        >
          {HOST_MORE.map((item) => (
            <a
              key={item.key}
              href={item.href}
              {...newTabProps(item.href)}
              className={`account-menu-action ${activeNav === item.key ? 'active' : ''}`}
              role="menuitem"
              onClick={(e) => handleNav(e, item.href)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMoreOpen(false);
                openPinMenu({ page: item.href, label: item.label, href: item.href, x: e.clientX, y: e.clientY, returnFocus: moreBtnRef.current });
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: '.45rem', flexShrink: 0 }}
              >
                {item.icon}
              </svg>
              {item.label}
              {startPage.pinned === item.href && (
                <span className="more-menu-pin" title="Start page" aria-label="(start page)"><PinIcon filled /></span>
              )}
            </a>
          ))}
        </div>

        {/* More button */}
        <button
          type="button"
          ref={moreBtnRef}
          className={`nav-item ${isMoreActive || moreOpen ? 'active' : ''}`}
          id="more-nav-btn"
          title={tip('More')}
          aria-haspopup="true"
          aria-expanded={moreOpen}
          aria-controls="more-menu"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setAccountOpen(false);
            setMoreOpen((prev) => !prev);
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <circle cx="8" cy="12" r="1.5" fill="currentColor" stroke="none" />
            <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
            <circle cx="16" cy="12" r="1.5" fill="currentColor" stroke="none" />
          </svg>
          More
        </button>

        <StartPageMenu request={pinMenu} state={startPage} onOpen={(href) => { closeMobile(); void router.push(href); }} onClose={closePinMenu} />
        <StartPageToast message={startPage.message} />

        {/* Account identity popup */}
        <div
          id="account-menu"
          ref={accountMenuRef}
          className="account-menu"
          role="menu"
          aria-label="Account menu"
          hidden={!accountOpen}
        >
          <div id="account-menu-list" className="account-menu-list">
            {linkedAccounts.length > 0 ? (
              linkedAccounts.map((acct) => {
                const isActive = acct.id === user?.id;
                const acctAvatar = personAvatarUrl(acct.avatar_url, acct.role, supabaseClient);
                return (
                  <button
                    key={acct.id}
                    type="button"
                    className={`account-menu-row ${isActive ? 'active' : ''}`}
                    onClick={() => { if (!isActive) handleSwitchAccount(acct); }}
                  >
                    <span className="account-menu-row-avatar">
                      {acctAvatar ? (
                        <img src={acctAvatar} alt="" />
                      ) : (
                        getInitial(acct.full_name)
                      )}
                    </span>
                    <span className="account-menu-row-info">
                      <span className="account-menu-row-name">
                        <MarkedText mark={<VerifiedBadge verified={acct.verified} size={14} />}>{acct.full_name || 'VaRoom member'}</MarkedText>
                      </span>
                      <span className="account-menu-row-username">
                        {acct.username ? `@${acct.username}` : acct.email || ''}
                      </span>
                    </span>
                    {isActive && (
                      <span className="account-menu-row-check" aria-label="Active account">
                        ✓
                      </span>
                    )}
                  </button>
                );
              })
            ) : user ? (
              <div className="account-menu-row active">
                <span className="account-menu-row-avatar">
                  {userAvatarUrl ? (
                    <img src={userAvatarUrl} alt="" />
                  ) : (
                    getInitial(user.full_name)
                  )}
                </span>
                <span className="account-menu-row-info">
                  <span className="account-menu-row-name"><MarkedText mark={<VerifiedBadge verified={user?.verified} size={14} />}>{displayName}</MarkedText></span>
                  <span className="account-menu-row-username">{displayUsername}</span>
                </span>
                <span className="account-menu-row-check" aria-label="Active account">
                  ✓
                </span>
              </div>
            ) : null}
          </div>
          <div className="account-menu-divider" />
          <button
            type="button"
            className={`account-menu-action ${linkedAccounts.length >= 3 ? 'disabled' : ''}`}
            id="account-add-btn"
            disabled={linkedAccounts.length >= 3}
            onClick={handleAddAccount}
          >
            {linkedAccounts.length >= 3 ? 'Account limit reached (3/3)' : 'Add an existing account'}
          </button>
          <a
            href="/settings"
            className="account-menu-action"
            id="account-manage-btn"
            onClick={(e) => handleNav(e, '/settings')}
          >
            Manage accounts
          </a>
          <button
            type="button"
            className="account-menu-action account-menu-logout"
            id="account-logout-btn"
            onClick={handleLogout}
          >
            Log out {user?.username ? `@${user.username}` : ''}
          </button>
        </div>

        {/* Account identity button at bottom */}
        <button
          type="button"
          ref={identityBtnRef}
          className="account-identity"
          id="account-identity-btn"
          title={tip('Account')}
          aria-haspopup="true"
          aria-expanded={accountOpen}
          aria-controls="account-menu"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMoreOpen(false);
            setAccountOpen((prev) => !prev);
          }}
        >
          <span className="account-identity-avatar" id="acct-avatar-collapsed" aria-hidden="true">
            {userAvatarUrl ? (
              <img src={userAvatarUrl} alt="" />
            ) : (
              getInitial(displayName)
            )}
          </span>
          <span className="account-identity-info">
            <span className="account-identity-name" id="acct-name-collapsed">
              <MarkedText mark={<VerifiedBadge verified={user?.verified} size={14} />}>{displayName}</MarkedText>
            </span>
            <span className="account-identity-username" id="acct-username-collapsed">
              {displayUsername}
            </span>
          </span>
          <svg
            className="account-identity-dots"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>
      </aside>
    </>
  );
}
