import React, { useEffect, useId, useRef, useState } from 'react';
import { getSupabaseClient } from '../../lib/supabase/client';
import { categoryLabel, fetchSuggestions, searchParts, type MarketplaceSearch, type Suggestions } from '../../lib/marketplace/marketplace';
import { readRecentSearches, rememberSearch } from '../../lib/marketplace/recentSearches';
import { personAvatarUrl } from '../resolveStoredPhotoUrl';
import { MarkedText, VerifiedBadge } from '../ui/VerifiedMarks';

// The Stays / Properties search box: the page's, and the map's. Typing fills
// a list under it and leaves the cards alone; Enter (or the list's first row)
// searches. The list offers the places, hosts and areas matching the words,
// within the search being shown, and this account's recent searches. Arrow
// keys move through it, Escape closes it, and Ctrl K (⌘ K) comes to the box.

export type SearchPick =
  | { kind: 'search'; q: string }
  | { kind: 'place'; id: string }
  | { kind: 'host'; id: string; username: string | null }
  | { kind: 'area'; area: string };

const SUGGEST_DELAY_MS = 200;
/** Fewer letters than this match too much to be worth suggesting. */
const MIN_LETTERS = 2;
const NONE: Suggestions = { places: [], hosts: [], areas: [] };

const icon = (path: React.ReactNode, size = 17) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>
);
export const SearchIcon = () => icon(<><circle cx="11" cy="11" r="7" /><path d="m16.5 16.5 4.5 4.5" /></>);
export const ClearIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
);
const PlaceIcon = () => icon(<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />, 16);
const PinIcon = () => icon(<><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>, 14);
const ClockIcon = () => icon(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>, 18);
const EnterIcon = () => icon(<path d="M19 5v6a3 3 0 0 1-3 3H6m0 0 4-4m-4 4 4 4" />, 14);

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text with every match of the words picked out. */
function Marked({ text, words }: { text: string; words: string }) {
  if (!words) return <>{text}</>;
  return <>{text.split(new RegExp(`(${escapeRegExp(words)})`, 'gi')).map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part))}</>;
}

const Where = ({ children, pin = true }: { children: React.ReactNode; pin?: boolean }) => (
  <span className="mkt-suggest-where">{pin && <PinIcon />}<span>{children}</span></span>
);

interface Row { key: string; pick: SearchPick; body: React.ReactNode }

export default function SearchBox({ id, search, value, userId, className = '', autoFocus, shortcut, onChange, onPick, onClear, onLeave }: {
  id: string;
  /** The search shown: suggestions come from its side, category, trail and filters. */
  search: MarketplaceSearch;
  value: string;
  userId: string | null;
  className?: string;
  autoFocus?: boolean;
  /** Ctrl K (⌘ K on a Mac) comes to this box from anywhere on the page. */
  shortcut?: boolean;
  onChange: (value: string) => void;
  onPick: (pick: SearchPick) => void;
  onClear: () => void;
  /** Focus left the box, or Escape with nothing left to close. */
  onLeave?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<string[]>([]);
  const [found, setFound] = useState<{ words: string; scope: string; result: Suggestions } | null>(null);
  const [keyHint, setKeyHint] = useState('');
  const words = value.trim();
  const scope = JSON.stringify(searchParts({ ...search, q: '' }));

  // The shortcut, named for this computer (after mount: the server cannot know it).
  useEffect(() => {
    if (!shortcut) return undefined;
    setKeyHint(/Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘ K' : 'Ctrl K');
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcut]);

  // Suggestions for the words, a moment after the typing pauses.
  useEffect(() => {
    if (!open || words.length < MIN_LETTERS) return undefined;
    const client = getSupabaseClient();
    if (!client) return undefined;
    let live = true;
    const timer = window.setTimeout(() => {
      fetchSuggestions(client, search, words).then(
        (result) => { if (live) setFound({ words, scope, result }); },
        (error) => {
          console.error('Search suggestions could not load:', error);
          if (live) setFound({ words, scope, result: NONE });
        },
      );
    }, SUGGEST_DELAY_MS);
    return () => { live = false; window.clearTimeout(timer); };
    // The search is a new object on every render; its parts (scope) say when it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, words, scope]);

  useEffect(() => { setActive(-1); }, [words, open]);

  const openList = () => { setRecent(readRecentSearches(userId)); setOpen(true); };
  // The last list stays while the next loads, so it does not flash empty between letters.
  const shown = words.length >= MIN_LETTERS && found && found.scope === scope ? found.result : null;
  const settled = Boolean(found && found.words === words && found.scope === scope);
  const lower = words.toLowerCase();
  const avatarClient = getSupabaseClient();

  const groups: Array<{ id: string; title: string; rows: Row[] }> = [];
  if (words) {
    groups.push({ id: 'go', title: '', rows: [{ key: 'go', pick: { kind: 'search', q: words }, body: (
      <><span className="mkt-suggest-icon is-plain"><SearchIcon /></span>
        <span className="mkt-suggest-main"><strong>{words}</strong><span className="mkt-suggest-muted"> – Search places, areas and hosts</span></span>
        <kbd className="mkt-suggest-enter" aria-hidden="true"><EnterIcon /></kbd></>
    ) }] });
  }
  if (shown?.places.length) {
    groups.push({ id: 'places', title: 'Places', rows: shown.places.map((place) => ({ key: `place:${place.id}`, pick: { kind: 'place', id: place.id }, body: (
      <><span className="mkt-suggest-icon"><PlaceIcon /></span>
        <span className="mkt-suggest-main"><Marked text={place.title} words={words} /></span>
        <span className="mkt-suggest-tag">{categoryLabel(place.category)}</span>
        {place.location && <Where><Marked text={place.location} words={words} /></Where>}</>
    ) })) });
  }
  if (shown?.hosts.length) {
    groups.push({ id: 'hosts', title: 'Hosts', rows: shown.hosts.map((host) => {
      const avatar = personAvatarUrl(host.avatarUrl, 'host', avatarClient);
      return { key: `host:${host.id}`, pick: { kind: 'host', id: host.id, username: host.username }, body: (
        <><span className="mkt-suggest-avatar">{avatar ? <img src={avatar} alt="" loading="lazy" decoding="async" /> : host.name.charAt(0).toUpperCase()}</span>
          <span className="mkt-suggest-stack">
            <span className="mkt-suggest-main"><MarkedText mark={<VerifiedBadge verified={host.verified} size={14} />}><Marked text={host.name} words={words} /></MarkedText></span>
            {host.username && <span className="mkt-suggest-sub">@<Marked text={host.username} words={words} /></span>}
          </span>
          {host.area && <Where>{host.area}</Where>}</>
      ) };
    }) });
  }
  if (shown?.areas.length) {
    groups.push({ id: 'areas', title: 'Areas', rows: shown.areas.map((entry) => ({ key: `area:${entry.area}`, pick: { kind: 'area', area: entry.area }, body: (
      <><span className="mkt-suggest-icon"><PinIcon /></span>
        <span className="mkt-suggest-main"><Marked text={entry.area} words={words} /></span>
        <Where pin={false}>{entry.count === 1 ? '1 place' : `${entry.count} places`}</Where></>
    ) })) });
  }
  const recentShown = recent.filter((item) => !lower || (item.toLowerCase().includes(lower) && item.toLowerCase() !== lower));
  if (recentShown.length) {
    groups.push({ id: 'recent', title: 'Recent searches', rows: recentShown.map((item) => ({ key: `recent:${item}`, pick: { kind: 'search', q: item }, body: (
      <><span className="mkt-suggest-icon is-plain"><ClockIcon /></span><span className="mkt-suggest-main is-plain">{item}</span></>
    ) })) });
  }
  const rows = groups.flatMap((group) => group.rows);
  const listOpen = open && rows.length > 0;
  const nothing = settled && shown && !shown.places.length && !shown.hosts.length && !shown.areas.length;
  const note = words.length < MIN_LETTERS ? '' : !settled && !shown ? 'Looking…' : nothing ? 'No places, hosts or areas match yet.' : '';

  const choose = (pick: SearchPick) => {
    if (pick.kind === 'search') rememberSearch(userId, pick.q);
    setOpen(false);
    // Off the box, so a phone's keyboard makes way for the places.
    inputRef.current?.blur();
    onPick(pick);
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) { openList(); return; }
      // Round the rows and back to the box itself (-1).
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => ((current + 1 + step + rows.length + 1) % (rows.length + 1)) - 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (listOpen) setOpen(false);
      else if (value) onClear();
      else onLeave?.();
    }
  };

  let index = -1;
  return (
    <form
      className={`mkt-search${className ? ` ${className}` : ''}`}
      role="search"
      onSubmit={(event) => { event.preventDefault(); choose(listOpen && rows[active] ? rows[active].pick : { kind: 'search', q: words }); }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setOpen(false);
        onLeave?.();
      }}
    >
      <SearchIcon />
      <input
        ref={inputRef}
        type="search"
        id={id}
        placeholder="Search by area, city or name"
        aria-label="Search places by area, city or name"
        enterKeyHint="search"
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={listOpen}
        aria-controls={listId}
        aria-activedescendant={listOpen && active >= 0 ? `${listId}-${active}` : undefined}
        autoFocus={autoFocus}
        value={value}
        onFocus={openList}
        onChange={(event) => { onChange(event.target.value); if (!open) openList(); }}
        onKeyDown={onKeyDown}
      />
      <span className="mkt-search-end">
        {value
          ? <button type="button" className="mkt-search-clear" aria-label="Clear search" onClick={() => { onClear(); inputRef.current?.focus(); }}><ClearIcon /></button>
          : keyHint && <kbd className="mkt-search-key" aria-hidden="true">{keyHint}</kbd>}
      </span>
      {listOpen && (
        // Pressing in the list keeps the focus in the box, so a click lands on its row.
        <div className="mkt-suggest" id={listId} role="listbox" aria-label="Suggestions" onMouseDown={(event) => event.preventDefault()}>
          {groups.map((group) => (
            <div key={group.id} className="mkt-suggest-group" role="group" aria-label={group.title || 'Search'}>
              {group.title && <div className={group.id === 'recent' ? 'mkt-suggest-label' : 'mkt-suggest-rule'} aria-hidden="true">{group.title}</div>}
              {group.rows.map((row) => {
                index += 1;
                const at = index;
                return (
                  <div key={row.key} id={`${listId}-${at}`} role="option" aria-selected={at === active}
                    className={`mkt-suggest-row${at === active ? ' is-active' : ''}`}
                    onMouseEnter={() => setActive(at)} onClick={() => choose(row.pick)}>{row.body}</div>
                );
              })}
              {group.id === 'go' && note && <p className="mkt-suggest-note" role="status">{note}</p>}
            </div>
          ))}
        </div>
      )}
    </form>
  );
}
