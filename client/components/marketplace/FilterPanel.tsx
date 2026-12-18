import React, { useEffect, useRef, useState } from 'react';
import { BEDROOMS, PURPOSES } from '../../lib/marketplace/drilldown';
import {
  amenityChoices, carryFilters, NO_FILTERS, offersBaths, offersBedrooms, offersGuests, offersSizes, placeChoices, priceLabel, priceScale, stepChoices,
  typeOptions, type AreaCount, type MarketplaceFilters, type StepChoices,
} from '../../lib/marketplace/filters';
import { searchPath, type MarketplaceSearch } from '../../lib/marketplace/marketplace';
import { amenityIcon } from '../../lib/marketplace/amenityIcons';
import Svg from '../booking/Svg';

// The Marketplace's custom filter. Laptops: a column in the place of the
// shell's icon rail. Phones: a full-screen sheet. Every change shows at once
// in the panel and reaches the list after a short pause, so ticking three
// boxes in a row is one request, not three. Loaded only when it is opened.

const COMMIT_MS = 300;
const AREAS_SHOWN = 6;
const AMENITIES_SHOWN = 8;

export interface FilterPanelProps {
  search: MarketplaceSearch;
  /** The areas with places in this category and trail; null while they load. */
  areas: AreaCount[] | null;
  near: boolean;
  locating: boolean;
  /** Near me's note: what it does, or why it could not. */
  nearNote: string;
  onNear: () => void;
  /** How many places match, for the phone sheet's button; null while loading. */
  total: number | null;
  onChange: (next: MarketplaceSearch) => void;
  /** Closes the panel, with a change still waiting to be applied (one address change for both). */
  onClose: (pending: MarketplaceSearch | null) => void;
}

const Icon = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const ICONS = {
  location: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11Zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  purpose: 'M3 11 12 4l9 7M5 10v10h14V10M10 20v-5h4v5',
  price: 'M12 3v18M17 7.5C17 5.6 14.8 4.5 12 4.5S7 5.6 7 7.5s2.2 2.9 5 3.5 5 1.6 5 3.5-2.2 3-5 3-5-1.1-5-3',
  type: 'M4 21V9l8-6 8 6v12H4Zm5 0v-6h6v6',
  beds: 'M3 18V7m0 6h18v5M7 13V9.5h5a3 3 0 0 1 3 3V13m-12 5v2m18-2v2',
  baths: 'M4 12h16v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5v-3Zm2 0V5a2 2 0 0 1 4 0',
  guests: 'M16 20v-1.5a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4V20M10 10.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm10 9.5v-1.5a4 4 0 0 0-3-3.9m-1-11a3.5 3.5 0 0 1 0 6.8',
  amenities: 'm12 3 1.9 5.2L19 10l-5.1 1.8L12 17l-1.9-5.2L5 10l5.1-1.8L12 3Z',
};
const CloseIcon = () => <Icon d="m6 6 12 12M18 6 6 18" />;

function Section({ title, icon, onClear, children }: { title: string; icon: string; onClear?: () => void; children: React.ReactNode }) {
  return (
    <section className="mkt-filter-sec" aria-label={title}>
      <div className="mkt-filter-head">
        <Icon d={icon} />
        <h3>{title}</h3>
        {onClear && <button type="button" className="mkt-filter-x" aria-label={`Clear ${title.toLowerCase()}`} onClick={onClear}><CloseIcon /></button>}
      </div>
      {children}
    </section>
  );
}

function Choice({ type = 'checkbox', name, checked, label, count, disabled, onChange }: {
  type?: 'checkbox' | 'radio'; name?: string; checked: boolean; label: string; count?: number; disabled?: boolean; onChange: () => void;
}) {
  return (
    <label className={`mkt-filter-choice is-${type}`}>
      <input type={type} name={name} checked={checked} disabled={disabled} onChange={onChange} />
      <span className="mkt-filter-mark" aria-hidden="true" />
      <span className="mkt-filter-text">{label}</span>
      {count !== undefined && <span className="mkt-filter-count">{count}</span>}
    </label>
  );
}

const Chips = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="mkt-filter-chips" role="group" aria-label={label}>{children}</div>;
const Chip = ({ on, label, icon, onClick }: { on: boolean; label: string; icon?: string; onClick: () => void }) => (
  <button type="button" className="mkt-filter-chip" aria-pressed={on} onClick={onClick}>{icon && <Svg markup={icon} />}{label}</button>
);

const toggle = (list: readonly string[], key: string) => (list.includes(key) ? list.filter((item) => item !== key) : [...list, key]);
/** "1+", "2+": a fewest-count row, with Any first. */
const MIN_COUNTS = [1, 2, 3, 4];

export default function FilterPanel({ search, areas, near, locating, nearNote, onNear, total, onChange, onClose }: FilterPanelProps) {
  // What the panel shows: the guest's latest choices, ahead of the list.
  const [draft, setDraft] = useState(search);
  const pending = useRef<MarketplaceSearch | null>(null);
  const timer = useRef(0);
  const [allAreas, setAllAreas] = useState(false);
  const [allAmenities, setAllAmenities] = useState(false);
  const [custom, setCustom] = useState(false);

  // A change made elsewhere (a tile, a chip, Back) shows here, unless the guest is mid-change.
  useEffect(() => { if (!pending.current) setDraft(search); }, [search]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const update = (next: MarketplaceSearch, wait = COMMIT_MS) => {
    setDraft(next);
    pending.current = next;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { pending.current = null; onChange(next); }, wait);
  };
  const close = () => {
    window.clearTimeout(timer.current);
    const next = pending.current;
    pending.current = null;
    onClose(next);
  };

  const { category } = draft;
  const path = searchPath(draft);
  const f = draft.filters || NO_FILTERS;
  const choices = stepChoices(category, path, f);
  const setFilters = (next: Partial<MarketplaceFilters>, wait?: number) => update({ ...draft, filters: { ...f, ...next } }, wait);
  /** Buy/Rent, types and bedrooms: placed in the trail where it can hold them (filters.placeChoices). */
  const setChoices = (next: Partial<StepChoices>) => {
    const placed = placeChoices(category, { ...choices, ...next }, f);
    // Buy prices a sale, Rent a month: a range from the other scale goes.
    update({ ...draft, path: placed.path, filters: carryFilters(placed.filters, { category, path }, { category, path: placed.path }) });
  };
  const clearAll = () => { setCustom(false); update({ ...draft, path: [], guests: '', filters: undefined }, 0); };

  const scale = priceScale(category, path);
  const preset = scale.presets.findIndex(([low, high]) => low === f.min && high === f.max);
  const priceMode = custom || (preset < 0 && (f.min || f.max)) ? 'custom' : preset >= 0 ? `p${preset}` : 'any';
  const low = f.min || 0;
  const high = f.max || scale.ceiling;
  const setLow = (value: number) => setFilters({ min: value > 0 ? Math.min(value, high - scale.step) : null }, 400);
  const setHigh = (value: number) => setFilters({ max: value < scale.ceiling ? Math.max(value, low + scale.step) : null }, 400);

  const areaList = (areas || []).concat(f.areas.filter((area) => !(areas || []).some((entry) => entry.area === area)).map((area) => ({ area, count: 0 })));
  const shownAreas = allAreas ? areaList : areaList.filter((entry, index) => index < AREAS_SHOWN || f.areas.includes(entry.area));
  const amenities = amenityChoices(category);
  const shownAmenities = allAmenities ? amenities : amenities.filter(([key], index) => index < AMENITIES_SHOWN || f.amenities.includes(key));
  const types = typeOptions(category);
  const guests = parseInt(draft.guests, 10) || 0;
  const guestSteps = category === 'venue' ? [50, 100, 200, 500] : [2, 4, 6, 8];
  const anything = path.length > 0 || guests > 0 || Boolean(draft.filters && (f.areas.length || f.min || f.max || f.kinds.length || f.sizes.length
    || f.bedrooms || f.baths || f.amenities.length));

  return (
    <div className="mkt-filter" role="region" aria-label="Custom filter">
      <style dangerouslySetInnerHTML={{ __html: FILTER_PANEL_STYLES }} />
      <div className="mkt-filter-top">
        <h2>Custom filter</h2>
        <button type="button" className="mkt-filter-clear" disabled={!anything} onClick={clearAll}>Clear all</button>
        <button type="button" className="mkt-filter-close" aria-label="Close the filter" onClick={close}><CloseIcon /></button>
      </div>

      <div className="mkt-filter-scroll">
        {category === 'property' && (
          <Section title="Buy or rent" icon={ICONS.purpose} onClear={choices.purpose ? () => setChoices({ purpose: '' }) : undefined}>
            <Chips label="Buy or rent">
              <Chip on={!choices.purpose} label="Any" onClick={() => setChoices({ purpose: '' })} />
              {PURPOSES.map(([value, label]) => <Chip key={value} on={choices.purpose === value} label={label} onClick={() => setChoices({ purpose: value })} />)}
            </Chips>
          </Section>
        )}

        <Section title="Location" icon={ICONS.location} onClear={f.areas.length ? () => setFilters({ areas: [] }) : undefined}>
          <Choice checked={near} disabled={locating} label={locating ? 'Finding you…' : 'Near me'} onChange={onNear} />
          {nearNote && <p className="mkt-filter-note" aria-live="polite">{nearNote}</p>}
          {areas === null ? (
            <div className="mkt-filter-loading" aria-hidden="true"><span /><span /><span /></div>
          ) : !areaList.length ? (
            <p className="mkt-filter-note">No areas listed here yet.</p>
          ) : (
            <>
              {shownAreas.map((entry) => (
                <Choice key={entry.area} checked={f.areas.includes(entry.area)} label={entry.area} count={entry.count || undefined}
                  onChange={() => setFilters({ areas: toggle(f.areas, entry.area) })} />
              ))}
              {areaList.length > AREAS_SHOWN && (
                <button type="button" className="mkt-filter-more" onClick={() => setAllAreas(!allAreas)}>
                  {allAreas ? 'Show fewer' : `Show all ${areaList.length} areas`}
                </button>
              )}
            </>
          )}
        </Section>

        <Section title="Price range" icon={ICONS.price} onClear={f.min || f.max ? () => { setCustom(false); setFilters({ min: null, max: null }, 0); } : undefined}>
          {scale.unit && <p className="mkt-filter-note">KSh per {scale.unit}</p>}
          <Choice type="radio" name="mkt-price" checked={priceMode === 'any'} label="Any price" onChange={() => { setCustom(false); setFilters({ min: null, max: null }, 0); }} />
          {scale.presets.map(([min, max], index) => (
            <Choice key={index} type="radio" name="mkt-price" checked={priceMode === `p${index}`} label={priceLabel(min, max)}
              onChange={() => { setCustom(false); setFilters({ min, max }, 0); }} />
          ))}
          <Choice type="radio" name="mkt-price" checked={priceMode === 'custom'} label="Custom" onChange={() => setCustom(true)} />
          {priceMode === 'custom' && (
            <div className="mkt-filter-range">
              <div className="mkt-filter-slider" style={{ '--low': `${(low / scale.ceiling) * 100}%`, '--high': `${(high / scale.ceiling) * 100}%` } as React.CSSProperties}>
                <input type="range" aria-label="Lowest price" min={0} max={scale.ceiling} step={scale.step} value={low} onChange={(event) => setLow(Number(event.target.value))} />
                <input type="range" aria-label="Highest price" min={0} max={scale.ceiling} step={scale.step} value={high} onChange={(event) => setHigh(Number(event.target.value))} />
              </div>
              <div className="mkt-filter-bounds">
                <label><span>Min</span><input type="number" inputMode="numeric" min={0} step={scale.step} placeholder="0" value={f.min || ''}
                  onChange={(event) => setFilters({ min: Number(event.target.value) > 0 ? Number(event.target.value) : null }, 600)} /></label>
                <label><span>Max</span><input type="number" inputMode="numeric" min={0} step={scale.step} placeholder="Any" value={f.max || ''}
                  onChange={(event) => setFilters({ max: Number(event.target.value) > 0 ? Number(event.target.value) : null }, 600)} /></label>
              </div>
            </div>
          )}
        </Section>

        {types.length > 0 && (
          <Section title="Type of place" icon={ICONS.type} onClear={choices.kinds.length ? () => setChoices({ kinds: [] }) : undefined}>
            {types.map(([value, label]) => (
              <Choice key={value} checked={choices.kinds.includes(value)} label={label} onChange={() => setChoices({ kinds: toggle(choices.kinds, value) })} />
            ))}
          </Section>
        )}

        {offersSizes(category) && (
          <Section title="Bedrooms" icon={ICONS.beds} onClear={choices.sizes.length ? () => setChoices({ sizes: [] }) : undefined}>
            <Chips label="Bedrooms">
              {BEDROOMS.map(([value, label]) => (
                <Chip key={value} on={choices.sizes.includes(value)} label={label.replace(/ bedrooms?$/, '')} onClick={() => setChoices({ sizes: toggle(choices.sizes, value) })} />
              ))}
            </Chips>
          </Section>
        )}
        {offersBedrooms(category) && (
          <Section title="Bedrooms" icon={ICONS.beds} onClear={f.bedrooms ? () => setFilters({ bedrooms: null }, 0) : undefined}>
            <Chips label="Bedrooms">
              <Chip on={!f.bedrooms} label="Any" onClick={() => setFilters({ bedrooms: null }, 0)} />
              {MIN_COUNTS.map((count) => <Chip key={count} on={f.bedrooms === count} label={`${count}+`} onClick={() => setFilters({ bedrooms: count }, 0)} />)}
            </Chips>
          </Section>
        )}
        {offersBaths(category) && (
          <Section title="Bathrooms" icon={ICONS.baths} onClear={f.baths ? () => setFilters({ baths: null }, 0) : undefined}>
            <Chips label="Bathrooms">
              <Chip on={!f.baths} label="Any" onClick={() => setFilters({ baths: null }, 0)} />
              {MIN_COUNTS.map((count) => <Chip key={count} on={f.baths === count} label={`${count}+`} onClick={() => setFilters({ baths: count }, 0)} />)}
            </Chips>
          </Section>
        )}
        {offersGuests(category) && (
          <Section title="Guests" icon={ICONS.guests} onClear={guests ? () => update({ ...draft, guests: '' }, 0) : undefined}>
            <Chips label="Guests">
              <Chip on={!guests} label="Any" onClick={() => update({ ...draft, guests: '' }, 0)} />
              {guestSteps.map((count) => <Chip key={count} on={guests === count} label={`${count}+`} onClick={() => update({ ...draft, guests: String(count) }, 0)} />)}
            </Chips>
          </Section>
        )}

        <Section title="Amenities" icon={ICONS.amenities} onClear={f.amenities.length ? () => setFilters({ amenities: [] }) : undefined}>
          <Chips label="Amenities">
            {shownAmenities.map(([value, label]) => (
              <Chip key={value} on={f.amenities.includes(value)} label={label} icon={amenityIcon(value)} onClick={() => setFilters({ amenities: toggle(f.amenities, value) })} />
            ))}
          </Chips>
          {amenities.length > AMENITIES_SHOWN && (
            <button type="button" className="mkt-filter-more" onClick={() => setAllAmenities(!allAmenities)}>{allAmenities ? 'Show fewer' : 'Show more'}</button>
          )}
        </Section>
      </div>

      {/* Phones: the sheet covers the list, so it says how many places match and goes back to them. */}
      <div className="mkt-filter-foot">
        <button type="button" className="pill-btn primary" onClick={close}>
          {total === null ? 'Show places' : total === 1 ? 'Show 1 place' : `Show ${total} places`}
        </button>
      </div>
    </div>
  );
}

/** The panel's own look, inside .marketplace-page (its colours are the page's). */
export const FILTER_PANEL_STYLES = `
  .marketplace-page .mkt-filter{ display:flex; flex-direction:column; height:100%; min-height:0; background:var(--card); color:var(--ink); }
  .marketplace-page .mkt-filter-top{ display:flex; align-items:center; gap:10px; padding:18px 16px 12px; border-bottom:1px solid var(--line); }
  .marketplace-page .mkt-filter-top h2{ flex:1; font-size:1.02rem; font-weight:700; letter-spacing:-.01em; }
  .marketplace-page .mkt-filter-clear{ border:0; background:none; padding:4px; font-size:.8rem; font-weight:600; color:var(--red); }
  .marketplace-page .mkt-filter-clear:disabled{ color:var(--muted); opacity:.6; cursor:default; }
  .marketplace-page .mkt-filter-close{ width:32px; height:32px; display:grid; place-items:center; border:0; border-radius:50%; background:var(--soft); color:var(--ink); }
  .marketplace-page .mkt-filter-scroll{ flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:6px 14px 20px; }
  .marketplace-page .mkt-filter-sec{ padding:12px 0 6px; }
  .marketplace-page .mkt-filter-sec + .mkt-filter-sec{ border-top:1px solid var(--line); }
  .marketplace-page .mkt-filter-head{ display:flex; align-items:center; gap:8px; height:36px; padding:0 6px 0 12px; margin-bottom:8px; border-radius:10px; background:var(--soft); color:var(--muted); }
  .marketplace-page .mkt-filter-head h3{ flex:1; margin:0; font-size:.82rem; font-weight:600; color:var(--ink); }
  .marketplace-page .mkt-filter-x{ width:26px; height:26px; display:grid; place-items:center; border:0; border-radius:50%; background:none; color:var(--muted); }
  @media (hover:hover){ .marketplace-page .mkt-filter-x:hover, .marketplace-page .mkt-filter-close:hover{ color:var(--ink); background:var(--nav-active-bg); } }
  .marketplace-page .mkt-filter-note{ margin:0 4px 6px; font-size:.74rem; color:var(--muted); line-height:1.4; }

  .marketplace-page .mkt-filter-choice{ position:relative; display:flex; align-items:center; gap:10px; min-height:34px; padding:0 4px; font-size:.85rem; cursor:pointer; }
  .marketplace-page .mkt-filter-choice input{ position:absolute; opacity:0; width:1px; height:1px; }
  .marketplace-page .mkt-filter-mark{ flex:none; width:18px; height:18px; border:1.5px solid var(--line-strong); border-radius:5px; background:var(--card); display:grid; place-items:center;
    transition:background var(--motion-micro,150ms) var(--ease-out,ease), border-color var(--motion-micro,150ms) var(--ease-out,ease); }
  .marketplace-page .mkt-filter-choice.is-radio .mkt-filter-mark{ border-radius:50%; }
  .marketplace-page .mkt-filter-choice input:checked + .mkt-filter-mark{ background:var(--red); border-color:var(--red); }
  .marketplace-page .mkt-filter-choice input:checked + .mkt-filter-mark::after{ content:''; width:8px; height:5px; margin-top:-2px; border:2px solid #fff; border-top:0; border-right:0; transform:rotate(-45deg); }
  .marketplace-page .mkt-filter-choice.is-radio input:checked + .mkt-filter-mark::after{ width:6px; height:6px; margin:0; border:0; border-radius:50%; background:#fff; transform:none; }
  .marketplace-page .mkt-filter-choice input:focus-visible + .mkt-filter-mark{ outline:2px solid var(--ink); outline-offset:2px; }
  .marketplace-page .mkt-filter-choice input:disabled ~ *{ opacity:.6; cursor:progress; }
  .marketplace-page .mkt-filter-text{ flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .marketplace-page .mkt-filter-count{ font-size:.74rem; color:var(--muted); }
  .marketplace-page .mkt-filter-more{ border:0; background:none; padding:6px 4px; font-size:.8rem; font-weight:600; color:var(--red); }

  .marketplace-page .mkt-filter-chips{ display:flex; flex-wrap:wrap; gap:6px; padding:2px 0 4px; }
  .marketplace-page .mkt-filter-chip{ display:inline-flex; align-items:center; gap:6px; height:32px; padding:0 13px; border-radius:999px; border:1px solid var(--line-strong); background:var(--card); font-size:.8rem; font-weight:600;
    transition:background var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease); }
  .marketplace-page .mkt-filter-chip svg{ flex:none; width:15px; height:15px; }
  .marketplace-page .mkt-filter-chip[aria-pressed="true"]{ background:var(--red); border-color:var(--red); color:#fff; }
  .marketplace-page .mkt-filter-chip:active{ transform:scale(var(--press-scale,.97)); }
  @media (hover:hover){ .marketplace-page .mkt-filter-chip[aria-pressed="false"]:hover{ background:var(--soft); } }

  .marketplace-page .mkt-filter-loading{ display:grid; gap:10px; padding:6px 4px; }
  .marketplace-page .mkt-filter-loading span{ height:12px; border-radius:5px; background:var(--soft); }
  .marketplace-page .mkt-filter-loading span:nth-child(2){ width:70%; }
  .marketplace-page .mkt-filter-loading span:nth-child(3){ width:50%; }

  /* Two thumbs on one track: the inputs overlap, and only their thumbs take the pointer. */
  .marketplace-page .mkt-filter-range{ padding:6px 4px 2px; }
  .marketplace-page .mkt-filter-slider{ position:relative; height:24px; }
  .marketplace-page .mkt-filter-slider::before, .marketplace-page .mkt-filter-slider::after{ content:''; position:absolute; top:10px; height:4px; border-radius:2px; }
  .marketplace-page .mkt-filter-slider::before{ left:0; right:0; background:var(--soft); }
  .marketplace-page .mkt-filter-slider::after{ left:var(--low); right:calc(100% - var(--high)); background:var(--red); }
  .marketplace-page .mkt-filter-slider input{ position:absolute; inset:0; width:100%; margin:0; background:none; pointer-events:none; -webkit-appearance:none; appearance:none; z-index:1; }
  .marketplace-page .mkt-filter-slider input::-webkit-slider-thumb{ pointer-events:auto; -webkit-appearance:none; width:18px; height:18px; border-radius:50%; background:#fff; border:2px solid var(--red); box-shadow:0 1px 4px rgba(0,0,0,.2); cursor:grab; }
  .marketplace-page .mkt-filter-slider input::-moz-range-thumb{ pointer-events:auto; width:14px; height:14px; border-radius:50%; background:#fff; border:2px solid var(--red); cursor:grab; }
  .marketplace-page .mkt-filter-slider input::-moz-range-track{ background:none; }
  .marketplace-page .mkt-filter-bounds{ display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:8px; }
  .marketplace-page .mkt-filter-bounds label{ display:flex; align-items:center; gap:6px; height:36px; padding:0 10px; border:1px solid var(--line-strong); border-radius:10px; font-size:.74rem; color:var(--muted); }
  .marketplace-page .mkt-filter-bounds input{ flex:1; min-width:0; border:0; outline:none; background:none; color:var(--ink); font-size:.82rem; -moz-appearance:textfield; }
  .marketplace-page .mkt-filter-bounds input::-webkit-inner-spin-button{ -webkit-appearance:none; }
  .marketplace-page .mkt-filter-bounds label:focus-within{ border-color:var(--ink); }

  .marketplace-page .mkt-filter-foot{ display:none; }
  @media (max-width:860px){
    .marketplace-page .mkt-filter-top{ padding-top:max(16px, env(safe-area-inset-top)); }
    .marketplace-page .mkt-filter-foot{ display:block; padding:12px 16px max(12px, env(safe-area-inset-bottom)); border-top:1px solid var(--line); }
    .marketplace-page .mkt-filter-foot .pill-btn{ width:100%; min-height:46px; }
  }
  @media (prefers-reduced-motion:reduce){
    .marketplace-page .mkt-filter-chip, .marketplace-page .mkt-filter-mark{ transition:none; }
    .marketplace-page .mkt-filter-chip:active{ transform:none; }
  }
`;
