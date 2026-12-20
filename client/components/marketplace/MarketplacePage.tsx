import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import { useAuth } from '../../lib/auth/AuthProvider';
import { getSupabaseClient } from '../../lib/supabase/client';
import { loginUrl } from '../../lib/safeRedirect';
import { accountRole, needsOnboarding, profileLoaded } from '../../lib/types/profile';
import { toggleBookmark } from '../../lib/bookmarks/bookmarks';
import { useSavedListingIds } from '../../lib/bookmarks/useSavedListingIds';
import {
  emptyMessage, fetchAreaCounts, fetchListingPage, fetchListingPins, fetchListingsByIds, getCachedPage, getListScroll, orderListings, pageCount, pageFromQuery, pageSizeFor,
  PHONE_QUERY, preferredCategories, searchFromQuery, sideOfQuery, countOnOtherSide, CATEGORY_LABELS, searchParts, searchPath, searchSummary, setCachedPage, setListScroll, type ListingPage,
  type MarketplaceListing, type MarketplaceSearch, type SummaryKey,
} from '../../lib/marketplace/marketplace';
import { activeCount, carryFilters, filterQuery, trimChoices, withoutPart, type AreaCount } from '../../lib/marketplace/filters';
import { startListingChat } from '../../lib/chat/startChat';
import { groupPins, spotToRead, type MapPin } from '../../lib/marketplace/mapPins';
import { choose, crumbs, currentStep, encodeTrail, marketplaceHref, pathQuery } from '../../lib/marketplace/drilldown';
import { PICKER_TILES, selectedTile, stepImage } from '../../lib/marketplace/categoryTiles';
import TrailNav, { TRAIL_STYLES } from './TrailNav';
import BuildState, { isBuilding } from '../BuildState';
import {
  distanceLabel, forgetViewerPoint, listingDistanceKm, listingPoint, NEAR_PROBLEMS, readViewerPoint, rememberViewerPoint, requestViewerPoint, type ViewerPoint,
} from '../../lib/marketplace/nearMe';
import MarketplaceMap from './MarketplaceMap';
import MarketplaceCard from './MarketplaceCard';
import CategoryStrip, { type CategoryTile } from './CategoryStrip';
import MenuButton from '../shell/MenuButton';
import { MARKETPLACE_STYLES } from './marketplaceStyles';
import { MAP_CARD_TARGET, useCardGrid } from './useCardGrid';
import { useCardMoves } from './useCardMoves';
import Pager from '../ui/Pager';
import { CLIENT_SETUP } from '../../lib/navigation/startPage';
import { otherSide, rememberSide, SIDE_KEYS, SIDES, sideOfInterest, type Side } from '../../lib/marketplace/sides';

// A new client's interests card over this page; its code loads only when it opens.
const InterestsOverlay = dynamic(() => import('../onboarding/InterestsOverlay'), { ssr: false });
// The custom filter and its featured place: loaded when the filter is first opened.
const FilterPanel = dynamic(() => import('./FilterPanel'), { ssr: false });
const FeaturedListing = dynamic(() => import('./FeaturedListing'), { ssr: false });

// Marketplace (migrated from legacy-pages/marketplace.html), in two sides:
// Stays (/stays: Airbnbs, hotels, event venues) and Properties (/properties:
// homes to buy or rent, offices, shops), each its own page rendering this
// with its `side` (lib/marketplace/sides). Every publicly listed space of the
// side, searchable and by category, for visitors, clients and hosts. A link
// to a category of the other side is moved there; the side opened is
// remembered for the account, and /marketplace opens it (pages/marketplace.tsx).
//
// Signed in, it sits in the account's shell (the role's own sidebar,
// as an icon-only rail on laptops and desktops) with the app's mobile
// navigation on phones; visitors get the page alone, with a bar to log in or
// sign up. The sidebar reaches the other side on laptops; phones and visitors
// get a switch in the header.
//
// One search box for every width: results follow the typing (after a short
// pause) and Enter searches at once. A summary line names the search, the
// category and any guests filter, each removable. The cards follow the one
// grid standard (useCardGrid): about 280px wide, as many columns as fit, and
// one full-width card per row on phones. The list is paged for fast scanning
// (lib/marketplace: three full rows on laptops and desktops, twelve on
// phones), the page in the address (?page=); the next page loads in the
// background. Back from a listing shows the same page at the same scroll
// position.
//
// Property, Offices and Shops narrow step by step: choosing one swaps the
// category tabs for its next step (Property: Buy/Rent → type → bedrooms), and
// a breadcrumb (Properties › Property › Buy › Apartment) leads back to any
// step. Each step is in the page address, so Back, Forward and shared links
// keep it; a listing opened from a step carries the trail to its page.
//
// A new client lands here with ?setup=interests: the "What are you looking
// for?" card opens centred over this page, and each pick re-ranks it live.
//
// Filters (?filters=1) opens the custom filter: on laptops and desktops the
// panel takes the place of the shell's icon rail (hidden, not unmounted), the
// cards go two to a row, and a column on the right features the closest
// match — or the card picked — with a small map of the matches nearby. Under
// FEATURED_QUERY that column slides over the page when a card is picked. On
// phones the panel is a full-screen sheet and the cards open as usual.

type LoadState = 'idle' | 'loading' | 'error';

const SEARCH_DELAY_MS = 350;
/** Picks made close together (the interests card) share one request. */
const PICK_DELAY_MS = 250;
/** How long the first-load card reveal runs (rows arriving later appear at once). */
const REVEAL_MS = 800;

/** Each side's picker tiles (lib/marketplace/categoryTiles), as the strip draws them. */
const CATEGORY_TILES = Object.fromEntries(SIDE_KEYS
  .map((side) => [side, PICKER_TILES[side].map(({ value, label, image }) => ({ value, label, image }))])) as Record<Side, CategoryTile[]>;

/** Wide enough for the custom filter's featured column beside two cards and the panel. */
const FEATURED_QUERY = '(min-width: 1280px)';

/** Whether a media query matches (the phone page size, the featured column); null before the browser says. */
function useMedia(media: string): boolean | null {
  const [matches, setMatches] = useState<boolean | null>(null);
  useEffect(() => {
    const query = window.matchMedia(media);
    const update = () => setMatches(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [media]);
  return matches;
}

function SkeletonCard() {
  return (
    <div className="card skeleton-card" aria-hidden="true">
      <div className="card-media skeleton" />
      <div className="card-body">
        <div className="card-text">
          <div className="skeleton skeleton-line title" />
          <div className="skeleton skeleton-line host" />
          <div className="skeleton skeleton-line price" />
        </div>
      </div>
    </div>
  );
}

const sameSearch = (a: MarketplaceSearch, b: MarketplaceSearch) => JSON.stringify(searchParts(a)) === JSON.stringify(searchParts(b));

/** The element that scrolls the list: Marketplace's own body on laptops, the page (or the shell) on phones. */
function scrollParent(element: HTMLElement | null): HTMLElement | null {
  for (let node = element ? element.parentElement : null; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return (typeof document !== 'undefined' ? (document.scrollingElement as HTMLElement | null) : null);
}

const SearchIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m16.5 16.5 4.5 4.5" /></svg>
);
const ClearIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
);
const FiltersIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h10m4 0h2M4 12h4m4 0h8M4 18h12m4 0h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>
);
const SwapIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8h14m-4-4 4 4-4 4M20 16H6m4-4-4 4 4 4" /></svg>
);
const LocateIcon = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="5" /><path d="M12 1v3.4M12 19.6V23M1 12h3.4M19.6 12H23" /></svg>
);

export default function MarketplacePage({ side }: { side: Side }) {
  const router = useRouter();
  const sidePath = SIDES[side].path;
  const other = otherSide(side);
  const { status, user, session, profile, profileError } = useAuth();
  const userId = user?.id || null;
  const token = session?.access_token || null;
  // A client who has not finished onboarding picks interests over this page
  // (?setup=interests, InterestsOverlay); until saved, the picks rank it.
  const metadataRole: unknown = user?.user_metadata?.role;
  const role = accountRole(profile) || (metadataRole === 'client' || metadataRole === 'host' ? metadataRole : null);
  const settingUp = router.query.setup === CLIENT_SETUP && role === 'client' && needsOnboarding(profile);
  const [picks, setPicks] = useState<string[]>([]);
  // Only this side's interests rank it (Airbnbs + Rent: Airbnbs here, rentals on Properties).
  const preferredKey = (settingUp ? picks : preferredCategories(profile)).filter((key) => sideOfInterest(key) === side).join(',');
  const preferred = useMemo(() => (preferredKey ? preferredKey.split(',') : []), [preferredKey]);
  // A client's interests order the pages, so the first request waits for the account (no reshuffle after it loads).
  const accountKnown = status === 'signed-out' || profileLoaded(profile) || Boolean(profileError);
  // A link to the other side's category (/stays?category=office) belongs there.
  const owner = router.isReady ? sideOfQuery(router.query) : null;
  const elsewhere = owner && owner !== side ? owner : null;
  useEffect(() => {
    if (elsewhere) void router.replace({ pathname: SIDES[elsewhere].path, query: router.query });
  }, [elsewhere, router]);
  // The side opened is the one /marketplace opens next time, for this account
  // (once it is known), but not while the interests card is open: the client
  // chooses there, and the card remembers that side (InterestsOverlay).
  const choosing = router.query.setup === CLIENT_SETUP;
  useEffect(() => { if (status !== 'loading' && !choosing) rememberSide(userId, side); }, [status, userId, side, choosing]);

  const [search, setSearch] = useState<MarketplaceSearch | null>(null);
  // Near me: where the viewer is (this tab only, never sent anywhere), and why not.
  const [near, setNear] = useState<ViewerPoint | null>(null);
  const [nearProblem, setNearProblem] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  // The map beside the results, kept in the address (?map=1) so a refresh, Back
  // and a shared link all keep it. The viewer's own position never goes there.
  const mapOpen = router.isReady && router.query.map === '1';
  // The custom filter, in the address too (?filters=1); never with the map.
  const filtersOpen = router.isReady && router.query.filters === '1' && !mapOpen;
  const [pins, setPins] = useState<MapPin[]>([]);
  // A chosen marker. One place is picked out among the cards; a cell holding
  // several replaces them, because those places are what the marker stands for.
  const [spot, setSpot] = useState<MapPin | null>(null);
  const [spotCards, setSpotCards] = useState<MarketplaceListing[]>([]);
  // The map's search is an icon until it is asked for (it stays open while it holds words).
  const [finding, setFinding] = useState(false);
  const [draft, setDraft] = useState('');
  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const [total, setTotal] = useState(0);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [revealing, setRevealing] = useState(false);
  // The page size follows the grid: three rows of its columns, or twelve on phones.
  const [columns, setColumns] = useState<number | null>(null);
  const phone = useMedia(PHONE_QUERY);
  const wide = useMedia(FEATURED_QUERY);
  // The featured place: the card the guest picked, else the closest match.
  // Beside the cards from FEATURED_QUERY; narrower, it slides over the page.
  const [picked, setPicked] = useState<MarketplaceListing | null>(null);
  const [featuredOpen, setFeaturedOpen] = useState(false);
  const showFeatured = filtersOpen && phone === false;
  const featuredVisible = showFeatured && (wide === true || featuredOpen);
  const [areas, setAreas] = useState<AreaCount[] | null>(null);
  const [pinsLoaded, setPinsLoaded] = useState(false);
  const pageSize = columns !== null && phone !== null ? pageSizeFor(columns, phone) : null;
  const page = router.isReady ? pageFromQuery(router.query.page) : 1;
  // Saved listings for this account, shared with the rest of the app.
  const saved = useSavedListingIds(userId);
  const requestRef = useRef(0);
  const gridRef = useRef<HTMLDivElement>(null);
  // Beside the map the rail is narrow, so the same card aims smaller: two
  // spaces to a row, as in the list, never one very wide one.
  // With the custom filter open, two to a row, as many as the middle column has room for.
  useCardGrid(gridRef, { onColumns: setColumns, target: mapOpen ? MAP_CARD_TARGET : undefined, maxColumns: filtersOpen ? 2 : undefined });

  // A fix this tab already has (asked for before a reload or a page change).
  useEffect(() => { setNear(readViewerPoint(user?.id || null)); }, [user?.id]);

  /** Near me on (asking the browser the first time) or off again. */
  const toggleNear = useCallback(() => {
    setNearProblem(null);
    if (near) { setNear(null); forgetViewerPoint(user?.id || null); return; }
    const known = readViewerPoint(user?.id || null);
    if (known) { setNear(known); return; }
    setLocating(true);
    void requestViewerPoint().then((outcome) => {
      setLocating(false);
      if (outcome.kind !== 'ok') { setNearProblem(NEAR_PROBLEMS[outcome.kind]); return; }
      rememberViewerPoint(user?.id || null, outcome.point);
      setNear(outcome.point);
    });
  }, [near, user?.id]);

  /** In and out of the map or the custom filter, one at a time. A new history entry, so Back closes it too. */
  const setView = useCallback((view: 'map' | 'filters', open: boolean) => {
    const query = { ...router.query };
    delete query.map;
    delete query.filters;
    if (open) query[view] = '1';
    void router.push({ pathname: sidePath, query }, undefined, { shallow: true, scroll: false });
  }, [router, sidePath]);
  const openMap = useCallback(() => setView('map', true), [setView]);
  const closeMap = useCallback(() => setView('map', false), [setView]);
  const openFilters = useCallback(() => setView('filters', true), [setView]);

  // Every pinned place in this search, for the map: a point and a price each,
  // read only while a map is showing (the map, or the featured column's small
  // one). The cards stay paged, the map shows them all.
  const wantPins = mapOpen || featuredVisible;
  useEffect(() => {
    if (!wantPins || !search || !accountKnown) return undefined;
    const client = getSupabaseClient();
    if (!client) return undefined;
    let live = true;
    fetchListingPins(client, search, undefined, near).then(
      (rows) => { if (live) { setPins(groupPins(rows)); setPinsLoaded(true); } },
      (error) => {
        console.error('Marketplace map points could not load:', error);
        if (live) { setPins([]); setPinsLoaded(true); }
      },
    );
    return () => { live = false; };
  }, [wantPins, search, accountKnown, near]);

  // The custom filter's Location list: the areas with places in this category
  // and trail (cached in lib/marketplace; the last list stays until the next arrives).
  const areaKey = search ? JSON.stringify([search.category, searchPath(search)]) : '';
  useEffect(() => {
    if (!filtersOpen || !search) return undefined;
    const client = getSupabaseClient();
    if (!client) return undefined;
    let live = true;
    fetchAreaCounts(client, search).then(
      (rows) => { if (live) setAreas(rows); },
      (error) => {
        console.error('Marketplace areas could not load:', error);
        if (live) setAreas([]);
      },
    );
    return () => { live = false; };
    // Only the category and trail change the list (the search's other parts do not).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersOpen, areaKey]);

  // A chosen marker's places, read when the page being shown has not got them
  // (mapPins.spotToRead). Empty when the page already holds the lot, and that
  // marker is picked out among the cards instead.
  const pageIds = useMemo(() => new Set(listings.map((listing) => listing.id)), [listings]);
  const spotRead = spotToRead(spot, pageIds);
  useEffect(() => {
    if (!spotRead) { setSpotCards([]); return undefined; }
    const client = getSupabaseClient();
    if (!client) return undefined;
    let live = true;
    fetchListingsByIds(client, spotRead.split(',')).then(
      (rows) => { if (live) setSpotCards(rows); },
      (error) => {
        console.error('The places at this marker could not load:', error);
        if (live) setSpot(null);
      },
    );
    return () => { live = false; };
  }, [spotRead]);

  // Closing the map, or searching for something else, lets the marker go.
  useEffect(() => { setSpot(null); }, [mapOpen, search]);
  // A new search features its own closest match again.
  useEffect(() => { setPicked(null); setFeaturedOpen(false); }, [search, filtersOpen]);
  // The slide-over closes on Escape.
  useEffect(() => {
    if (!featuredOpen || wide) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setFeaturedOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [featuredOpen, wide]);

  // The search starts from the URL (client home's "Browse as Marketplace", the 404 page, the landing page).
  useEffect(() => {
    if (!router.isReady || search || elsewhere) return;
    const initial = searchFromQuery(router.query, side);
    setSearch(initial);
    setDraft(initial.q);
  }, [router.isReady, router.query, search, elsewhere, side]);

  /**
   * Runs a search and writes it to the page address. Typing replaces the
   * address; a category or step choice is a new history entry, so Back
   * returns to the step before.
   */
  const runSearch = useCallback((next: MarketplaceSearch, { step = false, panel }: { step?: boolean; panel?: boolean } = {}) => {
    setSearch((current) => (current && sameSearch(current, next) ? { ...next } : next));
    const query: Record<string, string | string[]> = {};
    if (next.q) query.q = next.q;
    if (next.category !== 'all') query.category = next.category;
    if (next.guests) query.guests = next.guests;
    Object.assign(query, pathQuery(next.category, searchPath(next)), filterQuery(next.filters));
    // The address is rebuilt from the search alone, so the map has to be
    // carried over: without this, picking a category, stepping into one,
    // searching or clearing would all drop out of the map and back to the
    // list. The breadcrumb is the only way out of it. The custom filter
    // stays open the same way, unless this change is the one closing it.
    if (router.query.map === '1') query.map = '1';
    if (panel ?? router.query.filters === '1') query.filters = '1';
    const go = step ? router.push : router.replace;
    void go({ pathname: sidePath, query }, undefined, { shallow: true, scroll: false });
  }, [router, sidePath]);

  // Back and Forward (and a breadcrumb link opened in this tab) change the
  // address without a choice here: the search follows the address.
  useEffect(() => {
    if (!router.isReady || !search || elsewhere) return;
    const fromAddress = searchFromQuery(router.query, side);
    if (sameSearch(fromAddress, search)) return;
    setSearch(fromAddress);
    setDraft(fromAddress.q);
    // Only an address change re-reads it; the search's own changes write the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady, router.asPath]);

  /** Another page of the same search: a new history entry (Back returns to the page before), or in place. */
  const goToPage = useCallback((next: number, { replace = false }: { replace?: boolean } = {}) => {
    const query = { ...router.query };
    if (next > 1) query.page = String(next); else delete query.page;
    const go = replace ? router.replace : router.push;
    void go({ pathname: sidePath, query }, undefined, { shallow: true, scroll: false });
  }, [router, sidePath]);

  // The screen gained or lost a column: the page size changes, so keep the
  // first listing that was showing on the page now shown.
  const sizeRef = useRef<number | null>(null);
  const remapRef = useRef<number | null>(null);
  useEffect(() => {
    const previous = sizeRef.current;
    sizeRef.current = pageSize;
    if (!previous || !pageSize || previous === pageSize || page === 1) return;
    const next = Math.floor(((page - 1) * previous) / pageSize) + 1;
    if (next === page) return;
    remapRef.current = next;
    goToPage(next, { replace: true });
    // Only a size change moves the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageSize]);

  // Coming back from a listing: the page where it was left, scrolled as it was (once, on arrival).
  const arrivingRef = useRef(true);
  const placeScroll = useCallback((current: MarketplaceSearch, at: number) => {
    const top = arrivingRef.current ? getListScroll(current, at) : null;
    arrivingRef.current = false;
    scrollTopRef.current = top || 0;
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      const scroller = scrollParent(gridRef.current);
      if (scroller && scroller.scrollTop !== (top || 0)) scroller.scrollTop = top || 0;
    }));
  }, []);

  // While the interests card is open, picks re-rank the page in place: the
  // listings stay on screen (no skeletons, no reveal), picks made close
  // together share one request, and the next page is not fetched ahead.
  const pickingRef = useRef(false);
  const shownRef = useRef(false);
  useEffect(() => { pickingRef.current = settingUp; }, [settingUp]);

  // The page for each search, page number and size: remembered pages at once,
  // otherwise from the server; then the next page is fetched in the background.
  useEffect(() => {
    if (!search || !pageSize || !accountKnown) return undefined;
    if (remapRef.current !== null && remapRef.current !== page) return undefined;
    remapRef.current = null;
    const client = getSupabaseClient();
    if (!client) return undefined;
    const request = ++requestRef.current;
    const show = (result: ListingPage) => {
      const pages = pageCount(result.total, pageSize);
      // A link to a page past the end (fewer places now): the last page.
      if (page > pages && result.listings.length === 0) { goToPage(pages, { replace: true }); return; }
      setListings(result.listings);
      setTotal(result.total);
      setLoadState('idle');
      shownRef.current = result.listings.length > 0;
      placeScroll(search, page);
      if (!pickingRef.current && page < pages && !getCachedPage(search, page + 1, pageSize, preferred, undefined, near)) {
        fetchListingPage(client, search, page + 1, pageSize, undefined, preferred, near)
          .then((next) => setCachedPage(search, page + 1, pageSize, next, preferred, undefined, near), () => { /* Fetched again when opened. */ });
      }
    };
    const cached = getCachedPage(search, page, pageSize, preferred, undefined, near);
    if (cached) { show(cached); return undefined; }
    const picking = pickingRef.current && shownRef.current;
    const load = () => fetchListingPage(client, search, page, pageSize, undefined, preferred, near).then((result) => {
      setCachedPage(search, page, pageSize, result, preferred, undefined, near);
      if (request !== requestRef.current) return;
      show(result);
      if (!picking) setRevealing(true);
    }, (error) => {
      if (request !== requestRef.current) return;
      console.error('Marketplace listings query failed:', error);
      setLoadState('error');
    });
    if (!picking) {
      setLoadState('loading');
      void load();
      return undefined;
    }
    const timer = window.setTimeout(() => { void load(); }, PICK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [search, page, pageSize, goToPage, placeScroll, accountKnown, preferred, near]);

  // The reveal plays once per network load.
  useEffect(() => {
    if (!revealing) return undefined;
    const timer = window.setTimeout(() => setRevealing(false), REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [revealing]);

  // Where the list is scrolled, kept as it changes: when the page closes, the
  // grid and its scroll box may already be gone, so it can't be read then.
  const scrollTopRef = useRef(0);
  useEffect(() => {
    if (loadState !== 'idle') return undefined;
    const scroller = scrollParent(gridRef.current);
    if (!scroller) return undefined;
    const target: HTMLElement | Window = scroller === document.scrollingElement ? window : scroller;
    const onScroll = () => { scrollTopRef.current = scroller.scrollTop; };
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => target.removeEventListener('scroll', onScroll);
  }, [loadState, listings.length]);

  // Remember where the page was scrolled when leaving the Marketplace.
  const latest = useRef({ search, page });
  latest.current = { search, page };
  useEffect(() => () => {
    const { search: left, page: at } = latest.current;
    if (left) setListScroll(left, at, scrollTopRef.current);
  }, []);

  // Typing searches after a short pause.
  useEffect(() => {
    if (!search) return undefined;
    const q = draft.trim();
    if (q === search.q) return undefined;
    const timer = window.setTimeout(() => runSearch({ ...search, q }), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft, search, runSearch]);

  // A page chosen in the pager: its listings from the top of the results.
  const choosePage = (next: number) => {
    const scroller = scrollParent(gridRef.current);
    if (scroller) scroller.scrollTop = 0;
    goToPage(next);
  };

  const openListing = (href: string) => {
    // Opened from a category or step, the listing's page shows the trail back
    // (from All, it carries the side, so the sidebar still lights it).
    const trail = search ? encodeTrail(search.category, searchPath(search)) || search.side : '';
    const target = trail ? `${href}${href.includes('?') ? '&' : '?'}trail=${encodeURIComponent(trail)}` : href;
    router.push(userId ? target : loginUrl(target));
  };
  const save = (listingId: string) => {
    const client = getSupabaseClient();
    if (!userId || !client) { router.push(loginUrl(router.asPath || sidePath)); return; }
    toggleBookmark(client, userId, listingId).catch((error) => console.error('Listing bookmark could not be updated:', error));
  };

  const active = useMemo<MarketplaceSearch>(() => search || { side, q: '', category: 'all', guests: '', path: [] }, [search, side]);
  const path = searchPath(active);
  /**
   * The trail moves to a category and steps: the custom filter's choices go
   * with it where the new place offers them, and the panel's extra types and
   * bedrooms from the moved step down are dropped with the steps themselves.
   */
  const moveTo = (category: string, nextPath: string[], from: number) => runSearch({
    ...active, category, path: nextPath, filters: trimChoices(category, carryFilters(active.filters, { category: active.category, path }, { category, path: nextPath }), from),
  }, { step: true });
  const chooseTile = (value: string) => {
    const tile = PICKER_TILES[side].find((option) => option.value === value);
    if (tile) moveTo(tile.category, [...tile.path], 0);
  };
  const stepRow = currentStep(active.category, path);
  const chooseStep = (index: number, value: string) => moveTo(active.category, choose(path, index, value), index);
  const words: Record<string, string> = { q: active.q, guests: active.guests };
  const trail = crumbs(active.category, CATEGORY_LABELS[active.category] || active.category, path, words);
  /** A breadcrumb part goes back to that step here (the side, the category, then each step). */
  const backTo = (index: number) => {
    if (index === 0) moveTo('all', [], 0);
    else moveTo(active.category, path.slice(0, index - 1), index - 1);
  };
  const submit = () => runSearch({ ...active, q: draft.trim() });
  const clearSearch = () => { setDraft(''); runSearch({ ...active, q: '' }); };
  const removePart = (key: SummaryKey, value?: string) => {
    if (key === 'q') { clearSearch(); return; }
    if (key === 'guests') { runSearch({ ...active, guests: '' }); return; }
    runSearch({ ...active, filters: withoutPart(active.filters, key, value) });
  };
  /** Closes the custom filter, with the panel's last change if it had not been applied yet (one address change). */
  const closeFilters = (pending: MarketplaceSearch | null) => {
    if (pending) runSearch(pending, { step: true, panel: false });
    else setView('filters', false);
  };
  const clearAll = () => { setDraft(''); runSearch({ side, q: '', category: 'all', guests: '', path: [] }, { step: true }); };
  const ordered = useMemo(
    () => (near ? listings : orderListings(listings, active, preferred)),
    [listings, active, preferred, near],
  );
  // The map's key appears only when there is something to draw. Until a host
  // pins a place the Marketplace has no map worth opening, so it offers none.
  const canMap = useMemo(() => ordered.some((listing) => listingPoint(listing) !== null), [ordered]);
  /** A chosen marker's places take the cards over, when the page has not got them. */
  const spotTakesRail = Boolean(spotRead);
  /** The cards the rail shows: a chosen marker's places, else this page's. */
  const railCards = spotTakesRail ? spotCards : ordered;
  // Words that find nothing here may find places on the other side: one count, only then.
  const [across, setAcross] = useState(0);
  const foundNothing = loadState === 'idle' && !railCards.length && !near && Boolean(active.q);
  useEffect(() => {
    setAcross(0);
    const client = getSupabaseClient();
    if (!foundNothing || !search || !client) return undefined;
    let live = true;
    countOnOtherSide(client, search).then((count) => { if (live) setAcross(count); }, () => { /* Only a hint: nothing to show. */ });
    return () => { live = false; };
  }, [foundNothing, search]);
  /** The one place picked out among the cards (a marker whose place is on this page). */
  const chosenId = spot && !spotTakesRail ? spot.ids[0] : null;
  /** The custom filter's featured place: the card picked, else the closest match (the top of the list). */
  const featured = showFeatured ? picked || railCards[0] || null : null;
  const outlinedId = showFeatured ? (featured ? featured.id : null) : chosenId;
  /** A card picked with the custom filter open: shown in the featured column (sliding it over narrower screens). */
  const feature = (listing: MarketplaceListing) => { setPicked(listing); setFeaturedOpen(true); };
  /** A marker on the featured column's map: its first place, from the page or read by its id. */
  const featurePin = (pin: MapPin) => {
    const id = pin.ids[0];
    const onPage = railCards.find((listing) => listing.id === id);
    if (onPage) { setPicked(onPage); return; }
    const client = getSupabaseClient();
    if (!client || !id) return;
    fetchListingsByIds(client, [id]).then(
      (rows) => { if (rows[0]) setPicked(rows[0]); },
      (error) => console.error('The place at this marker could not load:', error),
    );
  };
  /** Contact host: the chat about this listing (signing in first). */
  const contactHost = async (listing: MarketplaceListing) => {
    if (!userId) { await router.push(loginUrl(router.asPath || sidePath)); return; }
    await router.push(await startListingChat(listing.id));
  };
  // A newly featured place is read from the top of its column.
  const featuredRef = useRef<HTMLElement>(null);
  useEffect(() => { if (featuredRef.current) featuredRef.current.scrollTop = 0; }, [featured?.id]);
  /** The map fits its view to the places when the search changes, not otherwise. */
  const fitKey = `${active.category}|${searchPath(active).join('.')}|${active.q}|${active.guests}|${near ? 'near' : ''}`;
  // The cards glide to their new places as the client picks.
  useCardMoves(gridRef, settingUp, railCards.map((listing) => listing.id).join(','));
  const summary = searchSummary(active);
  const filterCount = activeCount(active.filters, active.guests) + path.length;
  const isPublic = status === 'signed-out';
  /** The other side, one tap away: in the visitors' bar, and beside the title on phones (laptops have the sidebar). */
  const sideSwitch = <Link href={SIDES[other].path} className="pill-btn mkt-side-switch">{SIDES[other].label}<SwapIcon /></Link>;

  /**
   * The category picker. It sits in the header, and moves onto the map (at
   * half the tile) when the map is open, so there is only ever one of it: the
   * drill-down steps and the trail cannot disagree between the two views.
   */
  const categoryRow = (compact: boolean) => (stepRow ? (
    // The category's next step replaces the category tiles (key: a new row starts at its own first tile).
    <CategoryStrip
      key={`${active.category}-${stepRow.index}`}
      label={stepRow.step.label}
      tiles={stepRow.step.options.map(([value, label]) => ({ value, label, image: stepImage(stepRow.step.key, value) }))}
      active={path[stepRow.index] || ''}
      controls="results-grid"
      stepKey={stepRow.step.key}
      compact={compact}
      onPick={(value) => chooseStep(stepRow.index, value)}
    />
  ) : (
    <CategoryStrip
      label="Property categories"
      tiles={CATEGORY_TILES[side]}
      active={selectedTile(active.category, path)}
      controls="results-grid"
      compact={compact}
      onPick={chooseTile}
    />
  ));

  let grid: React.ReactNode;
  if (loadState === 'loading') grid = Array.from({ length: pageSize || 9 }, (_, i) => <SkeletonCard key={i} />);
  else if (loadState === 'error') {
    grid = (
      <div className="empty-state is-error" role="alert">
        <h2>Listings could not load</h2>
        <p>Please check your connection and try again.</p>
        <button type="button" className="pill-btn primary" onClick={() => runSearch({ ...active })}>Try again</button>
      </div>
    );
  } else if (!railCards.length) {
    const empty = near
      ? { title: 'Nothing nearby yet', text: 'No place within 50 km of you is on the map yet. Turn Near me off to see everywhere.' }
      : emptyMessage(active);
    const clear = (summary.length > 0 || active.category !== 'all')
      ? <button type="button" className="pill-btn" onClick={clearAll}>Clear search</button>
      : null;
    const elsewhereLink = across > 0
      ? <Link className="pill-btn" href={marketplaceHref('all', [], { q: active.q }, other)}>{`See ${across} on ${SIDES[other].label}`}</Link>
      : null;
    // Nothing listed here yet is something VaRoom is still working on; a
    // search that found nothing is not, so it keeps the plain empty state.
    grid = (
      <div className="empty-state">
        {empty.building && !near && isBuilding()
          ? <BuildState title={empty.title} text={empty.text}>{clear}</BuildState>
          : <><h2>{empty.title}</h2><p>{empty.text}</p>{clear}{elsewhereLink}</>}
      </div>
    );
  } else {
    grid = railCards.map((listing) => (
      <MarketplaceCard key={listing.id} listing={listing} saved={saved.has(listing.id)} token={token} onOpen={showFeatured ? () => feature(listing) : openListing} onSave={save}
        distance={distanceLabel(listingDistanceKm(listing, near))} chosen={listing.id === outlinedId} />
    ));
  }

  return (
    <>
      <Head>
        <title>{`${SIDES[side].label} · VaRoom`}</title>
      </Head>
      <style dangerouslySetInnerHTML={{ __html: MARKETPLACE_STYLES + TRAIL_STYLES }} />
      <div className={`marketplace-page${isPublic ? ' public-marketplace' : ''}${canMap || mapOpen ? ' can-map' : ''}${mapOpen ? ' map-open' : ''}${filtersOpen ? ' filters-open' : ''}`}>
        {isPublic && (
          <div className="mkt-visitor">
            <Link href="/" className="logo" aria-label="VaRoom home"><span className="va">Va</span><span className="room">Room</span></Link>
            <div className="mkt-visitor-actions">
              {sideSwitch}
              <Link href={loginUrl(sidePath)} className="pill-btn">Log in</Link>
              <Link href="/?auth=signup" className="pill-btn primary">Sign up</Link>
            </div>
          </div>
        )}
        {filtersOpen && (
          <aside className="mkt-filter-col">
            <FilterPanel
              search={active}
              areas={areas}
              near={Boolean(near)}
              locating={locating}
              nearNote={nearProblem || (near ? 'Closest first, within 50 km. Places are shown to about a kilometre.' : '')}
              onNear={toggleNear}
              total={loadState === 'idle' ? total : null}
              onChange={(next) => runSearch(next)}
              onClose={closeFilters}
            />
          </aside>
        )}
        <header className="mkt-header">
          <div className="mkt-title-row">
            <div className="mkt-heading">
              <MenuButton />
              {/* On the map the title becomes the way back out of it. */}
              {mapOpen ? (
                <h1 className="mkt-mapcrumb">
                  <button type="button" onClick={closeMap}>{SIDES[side].label}</button>
                  <span aria-hidden="true">›</span>
                  <span aria-current="page">Map</span>
                </h1>
              ) : <h1>{SIDES[side].label}</h1>}
              {sideSwitch}
            </div>
            {/* The map has its own search, so the page's is put away there. */}
            {!mapOpen && (
            <form className="mkt-search" role="search" onSubmit={(event) => { event.preventDefault(); submit(); }}>
              <SearchIcon />
              <input
                type="search"
                id="q-dest"
                placeholder="Search by area, city or name"
                aria-label="Search places by area, city or name"
                enterKeyHint="search"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Escape' && draft) { event.preventDefault(); clearSearch(); } }}
              />
              {draft && <button type="button" className="mkt-search-clear" aria-label="Clear search" onClick={clearSearch}><ClearIcon /></button>}
            </form>
            )}
            {!mapOpen && (
              <button type="button" className={`mkt-filters-btn${filtersOpen ? ' is-on' : ''}`} aria-pressed={filtersOpen} onClick={filtersOpen ? () => closeFilters(null) : openFilters}>
                <FiltersIcon /><span>Filters</span>
                {filterCount > 0 && <span className="mkt-filters-count" aria-label={`${filterCount} on`}>{filterCount}</span>}
              </button>
            )}
          </div>
          {/* The picker is here, or on the map — never in both places at once.
              The map is the last tile of the row: the way in. The breadcrumb
              above is the way out, so the tile is not shown once it is open. */}
          {!mapOpen && (
            <div className="category-strip">
              {categoryRow(false)}
              {canMap && (
                <button type="button" className="mkt-cat mkt-cat-map" onClick={openMap}>
                  <img className="mkt-cat-photo" src="/assets/categories/map.svg" alt="" loading="lazy" decoding="async" draggable={false} />
                  <span className="mkt-cat-label">Map</span>
                </button>
              )}
            </div>
          )}
        </header>

        <div className="mkt-body">
          {mapOpen && (
            <div className="mkt-map-col">
              <MarketplaceMap pins={pins} selectedKey={spot ? spot.key : null} near={near} fitKey={fitKey} onPick={setSpot} />
              {/* The picker, at half the tile, straight on the map it filters,
                  with the page's search as an icon at the head of the row. */}
              <div className="mkt-map-cats">
                {finding || draft ? (
                  <form className="mkt-search is-on-map" role="search" onSubmit={(event) => { event.preventDefault(); submit(); }}>
                    <SearchIcon />
                    <input
                      type="search"
                      id="q-map"
                      placeholder="Search by area, city or name"
                      aria-label="Search places by area, city or name"
                      enterKeyHint="search"
                      autoFocus
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onBlur={() => { if (!draft) setFinding(false); }}
                      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); if (draft) clearSearch(); setFinding(false); } }}
                    />
                    {draft && <button type="button" className="mkt-search-clear" aria-label="Clear search" onClick={clearSearch}><ClearIcon /></button>}
                  </form>
                ) : (
                  <button type="button" className="mkt-map-find" aria-label="Search places by area, city or name" onClick={() => setFinding(true)}><SearchIcon /></button>
                )}
                {categoryRow(true)}
              </div>
              <div className="mkt-map-near">
                <span className="mkt-map-note" aria-live="polite">
                  {nearProblem || (near ? 'Closest first, within 50 km. Places are shown to about a kilometre.' : '')}
                </span>
                <button
                  type="button"
                  className={`mkt-locate${near ? ' is-on' : ''}`}
                  aria-label={near ? 'Near me is on; turn it off' : 'Show the places near me'}
                  aria-pressed={Boolean(near)}
                  disabled={locating}
                  onClick={toggleNear}
                ><LocateIcon /></button>
              </div>
            </div>
          )}
          <main className="results-col">
            <TrailNav crumbs={trail} onBack={backTo} />
            <div className="mkt-near">
              <button
                type="button"
                className={`mkt-near-btn${near ? ' is-on' : ''}`}
                aria-pressed={Boolean(near)}
                disabled={locating}
                onClick={toggleNear}
              >{locating ? 'Finding you…' : near ? 'Near me · on' : 'Near me'}</button>
              <span className="mkt-near-note" aria-live="polite">
                {nearProblem || (near ? 'Closest first, within 50 km. Places are shown to about a kilometre.' : '')}
              </span>
            </div>
            {spot && spotTakesRail && (
              <div className="mkt-spot" aria-live="polite">
                <span>{spot.ids.length > 1 ? `${spot.ids.length} places at this marker` : 'One place at this marker'}</span>
                <button type="button" className="mkt-summary-clear" onClick={() => setSpot(null)}>Show all</button>
              </div>
            )}
            {summary.length > 0 && (
              <div className="mkt-summary" aria-live="polite">
                <span className="mkt-summary-label">Showing</span>
                {summary.map((part) => (
                  <button key={`${part.key}:${part.value || ''}`} type="button" className="mkt-summary-chip" aria-label={`Remove ${part.label}`} onClick={() => removePart(part.key, part.value)}>
                    {part.label}<ClearIcon />
                  </button>
                ))}
                {summary.length > 1 && <button type="button" className="mkt-summary-clear" onClick={clearAll}>Clear all</button>}
              </div>
            )}
            <div id="grid-view">
              <div className={`grid${revealing ? ' is-revealing' : ''}`} id="results-grid" ref={gridRef} aria-busy={loadState === 'loading'}>{grid}</div>
              {/* A chosen marker's places are not a page, so the pager steps aside. */}
              {loadState === 'idle' && pageSize && !spotTakesRail && (
                <div className="pagination" id="pagination">
                  <Pager page={page} pages={pageCount(total, pageSize)} phone={Boolean(phone)} onPage={choosePage} />
                </div>
              )}
            </div>
          </main>
          {showFeatured && (
            <aside className={`mkt-featured-col${featuredOpen ? ' is-open' : ''}`} ref={featuredRef} aria-label="The closest match">
              {featuredVisible && (
                <FeaturedListing
                  listing={featured}
                  loading={loadState === 'loading'}
                  pins={pinsLoaded ? pins : null}
                  isOwner={Boolean(featured && userId && featured.host_id === userId)}
                  onOpen={() => { if (featured) openListing(`/booking?listing=${featured.id}`); }}
                  onContact={() => (featured ? contactHost(featured) : Promise.resolve())}
                  onPickPin={featurePin}
                  onOpenMap={openMap}
                  onClose={wide ? undefined : () => setFeaturedOpen(false)}
                />
              )}
            </aside>
          )}
          {showFeatured && featuredOpen && !wide && (
            <button type="button" className="mkt-featured-backdrop" aria-label="Close the place" onClick={() => setFeaturedOpen(false)} />
          )}
        </div>

      </div>
      {settingUp && <InterestsOverlay onPicks={setPicks} />}
    </>
  );
}

