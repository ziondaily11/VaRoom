import React from 'react';
import { useLinkedAccounts } from '../../lib/account/accountActions';
import { personAvatarUrl } from '../resolveStoredPhotoUrl';
import { MarkedText, VerifiedBadge } from '../ui/VerifiedMarks';
import { logout, openAddAccountModal, switchToAccount } from './useShellChrome';

// The account menu's contents, the same in the host sidebar, the client
// sidebar and the top bar: the accounts signed in on this browser (tap one to
// switch), then adding one, managing them and logging out. `children` sit
// between the accounts and those actions (the top bar's Profile and so on).

const initialOf = (name?: string | null) => (String(name || '').trim().charAt(0) || '?').toUpperCase();

/** The signed-in account, shown alone when this browser has no linked accounts yet. */
export interface CurrentAccount { id: string | null; name: string; handle: string; avatar: string | null; verified?: boolean | null }

export default function AccountMenuList({ current, logoutLabel, ids = true, onNav, onClose, children }: {
  current: CurrentAccount | null;
  logoutLabel: string;
  /** The sidebars' element ids; off in the top bar, whose menu is on the page with theirs. */
  ids?: boolean;
  onNav: (event: React.MouseEvent, path: string) => void;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  const linkedAccounts = useLinkedAccounts();
  const full = linkedAccounts.length >= 3;
  const supabaseClient = typeof window !== 'undefined' ? window.supabaseClient : null;
  const id = (value: string) => (ids ? value : undefined);
  const row = (key: string, avatar: string | null, name: string, handle: string, verified: boolean | null | undefined, active: boolean, onClick?: () => void) => {
    const body = (
      <>
        <span className="account-menu-row-avatar">{avatar ? <img src={avatar} alt="" /> : initialOf(name)}</span>
        <span className="account-menu-row-info">
          <span className="account-menu-row-name"><MarkedText mark={<VerifiedBadge verified={verified} size={14} />}>{name}</MarkedText></span>
          <span className="account-menu-row-username">{handle}</span>
        </span>
        {active && <span className="account-menu-row-check" aria-label="Active account">✓</span>}
      </>
    );
    return onClick
      ? <button key={key} type="button" className={`account-menu-row ${active ? 'active' : ''}`} onClick={onClick}>{body}</button>
      : <div key={key} className="account-menu-row active">{body}</div>;
  };

  return (
    <>
      <div id={id('account-menu-list')} className="account-menu-list">
        {linkedAccounts.length > 0
          ? linkedAccounts.map((account) => {
            const active = account.id === current?.id;
            return row(
              account.id,
              personAvatarUrl(account.avatar_url, account.role, supabaseClient),
              account.full_name || 'VaRoom member',
              account.username ? `@${account.username.replace(/^@/, '')}` : account.email || '',
              account.verified,
              active,
              () => { if (!active) void switchToAccount(account.id); },
            );
          })
          : current && row('current', current.avatar, current.name, current.handle, current.verified, true)}
      </div>
      <div className="account-menu-divider" />
      {children}
      <button
        type="button"
        className={`account-menu-action ${full ? 'disabled' : ''}`}
        id={id('account-add-btn')}
        disabled={full}
        onClick={() => { onClose(); openAddAccountModal(); }}
      >
        {full ? 'Account limit reached (3/3)' : 'Add an existing account'}
      </button>
      <a href="/settings" className="account-menu-action" id={id('account-manage-btn')} onClick={(event) => onNav(event, '/settings')}>
        Manage accounts
      </a>
      <button
        type="button"
        className="account-menu-action account-menu-logout"
        id={id('account-logout-btn')}
        onClick={() => {
          // Clears this account's private data, signs out, tells other tabs and opens the login panel.
          onClose();
          try { sessionStorage.removeItem('varoom_user_role'); } catch { /* storage unavailable */ }
          void logout();
        }}
      >
        {logoutLabel}
      </button>
    </>
  );
}
