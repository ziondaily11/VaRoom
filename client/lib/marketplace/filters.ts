import { BEDROOMS, categorySteps, pathFilter, type Option } from './drilldown';

// The Marketplace's custom filter: the panel beside the cards (Location,
// Price range, Type of place, Bedrooms, Bathrooms, Amenities). Every option
// filters what hosts store, and every value travels in the page address, so a
// refresh, Back and a shared link keep it.
//
// The drill-down trail (Property › Rent › Apartment) and this panel are one
// set of choices. A single choice on a step goes in the trail, so the tiles
// and the breadcrumb show it; only what the trail cannot hold (two types, or a
// type with no Buy/Rent yet) goes beside it in `kinds` and `sizes`.
// Import-free apart from the drill-down, so it can be tested directly.

export interface MarketplaceFilters {
  /** Areas ticked under Location, matched in the listing's location text. */
  areas: string[];
  /** KSh bounds on the price the card shows (the sale price under Buy). */
  min: number | null;
  max: number | null;
  /** Types beyond the trail's one: Property types, or an office's or shop's. */
  kinds: string[];
  /** Property bedroom options beyond the trail's one. */
  sizes: string[];
  /** Fewest bedrooms (Airbnbs keep a count). */
  bedrooms: number | null;
  /** Fewest bathrooms. */
  baths: number | null;
  /** Amenities a place must all have (listing_booking_details.amenities keys). */
  amenities: string[];
}

export const NO_FILTERS: MarketplaceFilters = { areas: [], min: null, max: null, kinds: [], sizes: [], bedrooms: null, baths: null, amenities: [] };

/** The panel's amenity chips per category: the keys the wizard stores, in short words. */
export const AMENITY_CHOICES: Record<string, Option[]> = {
  property: [['parking', 'Parking'], ['security', 'Security'], ['power', 'Backup power'], ['borehole_water', 'Borehole'], ['garden', 'Garden'], ['gym', 'Gym'],
    ['pool', 'Pool'], ['furnished', 'Furnished'], ['balcony', 'Balcony'], ['wifi', 'Wi-Fi'], ['pet', 'Pets allowed'], ['elevator', 'Lift']],
  airbnb: [['wifi', 'Wi-Fi'], ['parking', 'Parking'], ['kitchen', 'Kitchen'], ['pool', 'Pool'], ['air_conditioning', 'Air conditioning'], ['workspace', 'Workspace'],
    ['tv', 'TV'], ['washing_machine', 'Washer'], ['balcony', 'Balcony'], ['pet', 'Pets allowed'], ['gym', 'Gym'], ['hot_tub', 'Hot tub']],
  hotel: [['hotel_high_speed_wifi', 'Wi-Fi'], ['hotel_complimentary_breakfast', 'Breakfast'], ['hotel_swimming_pool', 'Pool'], ['hotel_fitness_center', 'Gym'],
    ['hotel_onsite_parking', 'Parking'], ['hotel_restaurant_bar', 'Restaurant & bar'], ['hotel_airport_shuttle', 'Airport shuttle'], ['hotel_room_service', 'Room service'], ['hotel_pet_friendly', 'Pets allowed']],
  venue: [['parking', 'Parking'], ['venue_sound_system', 'Sound system'], ['venue_stage', 'Stage'], ['venue_outdoor_space', 'Outdoor space'], ['venue_in_house_catering', 'In-house catering'],
    ['venue_outside_catering', 'Outside caterers'], ['venue_bar', 'Bar'], ['venue_wheelchair_access', 'Wheelchair access'], ['wifi', 'Wi-Fi'], ['power', 'Backup power']],
  office: [['fibre', 'Fibre'], ['backup_generator', 'Generator'], ['guards', 'Guards'], ['cctv', 'CCTV'], ['lift', 'Lift'], ['ac_ventilation', 'AC'],
    ['private_washroom', 'Private washroom'], ['reception', 'Reception'], ['meeting_rooms', 'Meeting rooms'], ['accessibility', 'Accessible']],
  all: [['wifi', 'Wi-Fi'], ['parking', 'Parking'], ['power', 'Backup power'], ['pool', 'Pool'], ['gym', 'Gym'], ['garden', 'Garden'], ['security', 'Security'], ['pet', 'Pets allowed']],
};
AMENITY_CHOICES.shop = AMENITY_CHOICES.office;

export const amenityChoices = (category: string): Option[] => AMENITY_CHOICES[category] || AMENITY_CHOICES.all;

/** An amenity's short name, whichever category it came from ('' when unknown). */
export function amenityLabel(key: string): string {
  for (const options of Object.values(AMENITY_CHOICES)) {
    const found = options.find(([value]) => value === key);
    if (found) return found[1];
  }
  return '';
}

/** The type options the panel offers (Property types, an office's or a shop's); none elsewhere. */
export function typeOptions(category: string): Option[] {
  const step = categorySteps(category).find((entry) => entry.key === 'type' || entry.key === 'subtype');
  return step ? step.options : [];
}

/** What the panel offers for a category. */
export const offersSizes = (category: string) => category === 'property';
export const offersBedrooms = (category: string) => category === 'airbnb';
export const offersBaths = (category: string) => category === 'property' || category === 'airbnb';
export const offersGuests = (category: string) => category === 'airbnb' || category === 'hotel' || category === 'venue';

// ---------- Price ----------

export interface PriceScale {
  /** Changes with what is priced; moving to another scale lets the old range go. */
  key: string;
  /** What the amount is per ('' for a sale price or a mix). */
  unit: string;
  /** Under, between and over, as [min, max]. */
  presets: Array<[number | null, number | null]>;
  /** The slider's top. */
  ceiling: number;
  step: number;
}

const scale = (key: string, unit: string, low: number, high: number, ceiling: number, step: number): PriceScale =>
  ({ key, unit, presets: [[null, low], [low, high], [high, null]], ceiling, step });

/**
 * The price scale for what is being browsed: a sale price under Buy, a
 * month's rent, a night, a day of a venue, a month of an office or shop, or
 * the plain card price when the categories are mixed.
 */
export function priceScale(category: string, path: readonly string[]): PriceScale {
  if (category === 'property') return path[0] === 'buy' ? scale('buy', '', 10_000_000, 30_000_000, 100_000_000, 500_000) : scale('rent', 'month', 50_000, 150_000, 500_000, 5_000);
  if (category === 'airbnb' || category === 'hotel') return scale('night', 'night', 5_000, 10_000, 50_000, 500);
  if (category === 'venue') return scale('venue', '', 50_000, 150_000, 500_000, 5_000);
  if (category === 'office' || category === 'shop') return scale('space', 'month', 20_000, 100_000, 1_000_000, 5_000);
  return scale('any', '', 10_000, 100_000, 500_000, 5_000);
}

/** The details column the price bounds apply to: the sale price under Buy, else the card's price. */
export const priceColumn = (category: string, path: readonly string[]) => (category === 'property' && path[0] === 'buy' ? 'sale_price_amount' : 'price_amount');

/**
 * A short price: "KSh 45K", "KSh 1.2M". Used on map markers and price chips,
 * where a figure to the shilling would only crowd the few characters there are.
 */
export function shortPrice(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  const strip = (value: number) => String(Number(value.toFixed(1)));
  if (amount >= 1_000_000) return `KSh ${strip(amount / 1_000_000)}M`;
  if (amount >= 1_000) return `KSh ${strip(amount / 1_000)}K`;
  return `KSh ${Math.round(amount)}`;
}

/** "Under KSh 50K", "KSh 50K – 150K", "Over KSh 150K", or '' for no bounds. */
export function priceLabel(min: number | null, max: number | null): string {
  if (min && max) return `${shortPrice(min)} – ${shortPrice(max).replace('KSh ', '')}`;
  if (max) return `Under ${shortPrice(max)}`;
  if (min) return `Over ${shortPrice(min)}`;
  return '';
}

// ---------- The address ----------

type Query = Record<string, string | string[] | undefined>;
const values = (value: string | string[] | undefined): string[] => (Array.isArray(value) ? value : typeof value === 'string' ? [value] : []);
/** The known values named in a comma list, in the options' own order (so each set has one address). */
const known = (value: string | string[] | undefined, options: Option[]): string[] => {
  const wanted = new Set(values(value).join(',').split(',').map((part) => part.trim().toLowerCase()));
  return options.map(([key]) => key).filter((key) => wanted.has(key));
};
const amount = (value: string | string[] | undefined, top: number): number | null => {
  const text = values(value)[0] || '';
  const number = /^\d{1,12}$/.test(text) ? Number(text) : 0;
  return number > 0 ? Math.min(number, top) : null;
};

/** An area as the filter matches it: no characters that would break the query, short. */
export const cleanArea = (value: string): string => value.replace(/[%(),"\\*]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

/** Each word capitalised: hosts type "kilimani" and "Kilimani" for the same place. */
const titleCase = (value: string) => value.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, gap: string, letter: string) => gap + letter.toUpperCase());

/** The filters in the address, kept to what the category offers. */
export function filtersFromQuery(query: Query, category: string): MarketplaceFilters {
  return scopeFilters({
    areas: Array.from(new Set(values(query.area).map(cleanArea).filter(Boolean).map(titleCase))).slice(0, 12),
    min: amount(query.min, 1_000_000_000),
    max: amount(query.max, 1_000_000_000),
    kinds: known(query.kinds, typeOptions(category)),
    sizes: known(query.sizes, BEDROOMS),
    bedrooms: amount(query.bedrooms, 10),
    baths: amount(query.baths, 10),
    amenities: known(query.amenities, amenityChoices(category)),
  }, category);
}

/** The filters as address parameters (areas repeat: ?area=Kilimani&area=Karen). */
export function filterQuery(filters: MarketplaceFilters | undefined): Record<string, string | string[]> {
  const f = filters || NO_FILTERS;
  const query: Record<string, string | string[]> = {};
  if (f.areas.length) query.area = f.areas;
  if (f.min) query.min = String(f.min);
  if (f.max) query.max = String(f.max);
  if (f.kinds.length) query.kinds = f.kinds.join(',');
  if (f.sizes.length) query.sizes = f.sizes.join(',');
  if (f.bedrooms) query.bedrooms = String(f.bedrooms);
  if (f.baths) query.baths = String(f.baths);
  if (f.amenities.length) query.amenities = f.amenities.join(',');
  return query;
}

/** Only what the category offers: a link or a category change never carries a filter it cannot show. */
export function scopeFilters(filters: MarketplaceFilters, category: string): MarketplaceFilters {
  const types = new Set(typeOptions(category).map(([key]) => key));
  const amenities = new Set(amenityChoices(category).map(([key]) => key));
  return {
    areas: filters.areas,
    min: filters.min,
    max: filters.max && filters.min && filters.max < filters.min ? null : filters.max,
    kinds: filters.kinds.filter((key) => types.has(key)),
    sizes: offersSizes(category) ? filters.sizes : [],
    bedrooms: offersBedrooms(category) ? filters.bedrooms : null,
    baths: offersBaths(category) ? filters.baths : null,
    amenities: filters.amenities.filter((key) => amenities.has(key)),
  };
}

/**
 * The filters to keep when the trail moves (a tile, a step, the breadcrumb):
 * what the new category offers, without a price range from another scale.
 */
export function carryFilters(filters: MarketplaceFilters | undefined, from: { category: string; path: readonly string[] }, to: { category: string; path: readonly string[] }): MarketplaceFilters {
  const scoped = scopeFilters(filters || NO_FILTERS, to.category);
  const sameScale = priceScale(from.category, from.path).key === priceScale(to.category, to.path).key;
  return sameScale ? scoped : { ...scoped, min: null, max: null };
}

export const hasFilters = (filters: MarketplaceFilters | undefined): boolean => Boolean(filters && (filters.areas.length || filters.min || filters.max
  || filters.kinds.length || filters.sizes.length || filters.bedrooms || filters.baths || filters.amenities.length));

/** How many panel sections are narrowing the list (the Filters button's count). */
export function activeCount(filters: MarketplaceFilters | undefined, guests: string): number {
  const f = filters || NO_FILTERS;
  return [f.areas.length, f.min || f.max, f.kinds.length, f.sizes.length, f.bedrooms, f.baths, f.amenities.length, parseInt(guests, 10) > 0]
    .filter(Boolean).length;
}

// ---------- The trail and the panel, as one set of choices ----------

/** What the panel shows chosen for the steps: the trail's choices and the ones beyond it. */
export interface StepChoices { purpose: string; kinds: string[]; sizes: string[] }

const union = (first: readonly string[], second: readonly string[]) => Array.from(new Set([...first, ...second]));

export function stepChoices(category: string, path: readonly string[], filters: MarketplaceFilters | undefined): StepChoices {
  const f = filters || NO_FILTERS;
  const steps = categorySteps(category);
  const at = (key: string) => {
    const index = steps.findIndex((step) => step.key === key);
    return index >= 0 && path[index] ? [path[index]] : [];
  };
  return {
    purpose: at('purpose')[0] || '',
    kinds: union(at(category === 'property' ? 'type' : 'subtype'), f.kinds),
    sizes: union(at('beds'), f.sizes),
  };
}

/**
 * Places the panel's step choices: in order, each step with exactly one
 * choice goes in the trail while the trail can still reach it; from the first
 * step it cannot, the choices sit beside it in the filters. So one type is in
 * the breadcrumb (Property › Rent › Apartment), and two types are a chip.
 */
export function placeChoices(category: string, choices: StepChoices, filters: MarketplaceFilters): { path: string[]; filters: MarketplaceFilters } {
  const path: string[] = [];
  const placed: MarketplaceFilters = { ...filters, kinds: [], sizes: [] };
  let open = true;
  for (const step of categorySteps(category)) {
    const options = step.options.map(([key]) => key);
    const chosen = step.key === 'purpose' ? (choices.purpose ? [choices.purpose] : [])
      : options.filter((key) => (step.key === 'beds' ? choices.sizes : choices.kinds).includes(key));
    if (open && chosen.length === 1) { path.push(chosen[0]); continue; }
    open = false;
    if (step.key === 'beds') placed.sizes = chosen;
    else if (step.key !== 'purpose') placed.kinds = chosen;
  }
  return { path, filters: placed };
}

/**
 * The panel's extra types and bedrooms for the steps from `from` on, dropped:
 * the trail moved to a step above them (a tile, a step tile, the breadcrumb),
 * and choosing a step drops the ones after it, so their extras go with them.
 */
export function trimChoices(category: string, filters: MarketplaceFilters, from: number): MarketplaceFilters {
  const keys = categorySteps(category).slice(from).map((step) => step.key);
  return {
    ...filters,
    kinds: keys.includes('type') || keys.includes('subtype') ? [] : filters.kinds,
    sizes: keys.includes('beds') ? [] : filters.sizes,
  };
}

/**
 * How the trail and the filters narrow the details row together: the
 * trail's Buy/Rent, and every chosen type and bedroom option (one from the
 * trail, any more from the panel).
 */
export interface DetailFilter {
  purposes: string[] | null;
  includeNoPurpose: boolean;
  /** listing_booking_details.property_type, any of. */
  propertyTypes: string[];
  /** listing_booking_details.size_or_type, case-insensitively, any of. */
  sizeOrTypes: string[];
}

export function detailFilter(category: string, path: readonly string[], filters: MarketplaceFilters | undefined): DetailFilter {
  const f = filters || NO_FILTERS;
  const base = pathFilter(category, path);
  const fromPath = base.sizeOrType ? [base.sizeOrType] : [];
  const sizeLabel = (key: string) => (BEDROOMS.find(([value]) => value === key) || [key, key])[1];
  return {
    purposes: base.purposes,
    includeNoPurpose: base.includeNoPurpose,
    propertyTypes: category === 'property' ? union(base.propertyType ? [base.propertyType] : [], f.kinds) : [],
    sizeOrTypes: category === 'property' ? union(fromPath, f.sizes.map(sizeLabel))
      : category === 'office' || category === 'shop' ? union(fromPath, f.kinds) : fromPath,
  };
}

// ---------- Location ----------

export interface AreaCount { area: string; count: number }

/** The area a listing is in: the first part of its location text ("Kilimani, Nairobi" → "Kilimani"). */
export function areaOf(locationText: string | null | undefined): string {
  const text = String(locationText || '').trim();
  if (!text || /location to be added|not available|coming soon/i.test(text)) return '';
  return titleCase(cleanArea(text.split(',')[0]));
}

/** The areas with places in them, most places first. */
export function countAreas(rows: ReadonlyArray<{ location_text?: string | null }>): AreaCount[] {
  const counts = new Map<string, number>();
  rows.forEach((row) => {
    const area = areaOf(row.location_text);
    if (area) counts.set(area, (counts.get(area) || 0) + 1);
  });
  return Array.from(counts, ([area, count]) => ({ area, count })).sort((a, b) => b.count - a.count || a.area.localeCompare(b.area));
}

// ---------- The summary line ----------

export type FilterPart = 'area' | 'price' | 'kinds' | 'sizes' | 'bedrooms' | 'baths' | 'amenities';

/** The chips for the filters, one per removable part. */
export function filterChips(category: string, filters: MarketplaceFilters | undefined): Array<{ key: FilterPart; label: string; value?: string }> {
  const f = filters || NO_FILTERS;
  const chips: Array<{ key: FilterPart; label: string; value?: string }> = f.areas.map((area) => ({ key: 'area' as const, label: area, value: area }));
  const price = priceLabel(f.min, f.max);
  if (price) chips.push({ key: 'price', label: price });
  const names = (keys: string[], options: Option[]) => keys.map((key) => (options.find(([value]) => value === key) || [key, key])[1]).join(', ');
  if (f.kinds.length) chips.push({ key: 'kinds', label: names(f.kinds, typeOptions(category)) });
  if (f.sizes.length) chips.push({ key: 'sizes', label: names(f.sizes, BEDROOMS) });
  if (f.bedrooms) chips.push({ key: 'bedrooms', label: `${f.bedrooms}+ bedrooms` });
  if (f.baths) chips.push({ key: 'baths', label: `${f.baths}+ baths` });
  if (f.amenities.length) chips.push({ key: 'amenities', label: f.amenities.length === 1 ? amenityLabel(f.amenities[0]) || '1 amenity' : `${f.amenities.length} amenities` });
  return chips;
}

/** The filters without one chip's part. */
export function withoutPart(filters: MarketplaceFilters | undefined, key: FilterPart, value?: string): MarketplaceFilters {
  const f = filters || NO_FILTERS;
  switch (key) {
    case 'area': return { ...f, areas: f.areas.filter((area) => area !== value) };
    case 'price': return { ...f, min: null, max: null };
    default: return { ...f, [key]: key === 'bedrooms' || key === 'baths' ? null : [] };
  }
}
