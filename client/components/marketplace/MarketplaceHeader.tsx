import React from 'react';

// Marketplace's header: the title, the search and the category row. The page
// and client onboarding's backdrop both draw this one, so the backdrop always
// looks like the real Marketplace. Without onDraft the search is look-only.

const SearchIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m16.5 16.5 4.5 4.5" /></svg>
);
export const ClearIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
);

export default function MarketplaceHeader({ menu, draft = '', onDraft, onSubmit, onClear, strip }: {
  /** The phone menu button, left of the title. */
  menu?: React.ReactNode;
  draft?: string;
  onDraft?: (value: string) => void;
  onSubmit?: () => void;
  onClear?: () => void;
  /** The category row (CategoryStrip). */
  strip: React.ReactNode;
}) {
  return (
    <header className="mkt-header">
      <div className="mkt-title-row">
        <div className="mkt-heading">{menu}<h1>Marketplace</h1></div>
        <form className="mkt-search" role="search" onSubmit={(event) => { event.preventDefault(); onSubmit?.(); }}>
          <SearchIcon />
          <input
            type="search"
            id={onDraft ? 'q-dest' : undefined}
            placeholder="Search by area, city or name"
            aria-label="Search places by area, city or name"
            enterKeyHint="search"
            value={draft}
            readOnly={!onDraft}
            onChange={(event) => onDraft?.(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape' && draft && onClear) { event.preventDefault(); onClear(); } }}
          />
          {draft && onClear && <button type="button" className="mkt-search-clear" aria-label="Clear search" onClick={onClear}><ClearIcon /></button>}
        </form>
      </div>
      <div className="category-strip">{strip}</div>
    </header>
  );
}
