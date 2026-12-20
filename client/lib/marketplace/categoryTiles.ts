import { CATEGORY_LABELS } from './marketplace';
import type { StepKey } from './drilldown';
import type { Side } from './sides';

// The category pickers' tiles and their photos: the Marketplace's, and the
// same row on Client Home and Host Home.
//
// The top row is one tile per listing category, except Property, which splits
// into Buy and Rent so a guest names what they want in one tap instead of two.
// Each tile resolves to a real search — a category and, for Buy and Rent, the
// purpose step already chosen — so the address, the breadcrumb and the query
// are unchanged.
//
// Every tile carries a photo, here and on every drill-down step: a picker of
// pictures with a bare word in the middle of it reads as a gap, not a choice.

/** A tile in the top row: what it shows, and the search it stands for. */
export interface PickerTile {
  /** Its own key, which is also the selected-tile check. */
  value: string;
  label: string;
  /** Required: no tile in the picker is plain. */
  image: string;
  category: string;
  /** The drill-down steps the tile has already chosen (Buy and Rent). */
  path: string[];
}

/** Each category's photo, so the Marketplace and the homes cannot drift apart. */
export const CATEGORY_IMAGES: Record<string, string> = {
  all: '/assets/categories/all.jpg',
  airbnb: '/assets/bnb.jpg',
  hotel: '/assets/hote.jpg',
  venue: '/assets/event.jpg',
  office: '/assets/officea.jpg',
  shop: '/assets/categories/category-shop.jpg',
  property: '/assets/property-home.jpg',
};

const categoryTile = (value: string): PickerTile =>
  ({ value, label: value === 'all' ? 'All' : CATEGORY_LABELS[value], image: CATEGORY_IMAGES[value], category: value, path: [] });

/** Each side's picker (sides.ts): All, then the side's own categories. */
export const PICKER_TILES: Record<Side, PickerTile[]> = {
  stays: ['all', 'airbnb', 'hotel', 'venue'].map(categoryTile),
  properties: [
    categoryTile('all'),
    { value: 'buy', label: 'Buy', image: CATEGORY_IMAGES.property, category: 'property', path: ['buy'] },
    { value: 'rent', label: 'Rent', image: '/assets/categories/property-rent.jpg', category: 'property', path: ['rent'] },
    ...['office', 'shop'].map(categoryTile),
  ],
};
const ALL_PICKER_TILES = [...PICKER_TILES.stays, ...PICKER_TILES.properties];

/** A tile as the strip draws it, without the search it stands for. */
export type StripTile = Pick<PickerTile, 'value' | 'label' | 'image'>;

/**
 * Client Home's and Host Home's picker: the side's tiles, with Property
 * whole. Both homes filter their feed by category alone and never drill down,
 * so Buy and Rent are one Property tile here.
 */
export const HOME_SIDE_TILES: Record<Side, StripTile[]> = {
  stays: ['all', 'airbnb', 'hotel', 'venue'].map(categoryTile),
  properties: ['all', 'property', 'office', 'shop'].map(categoryTile),
};

/** Host Home's My Listings: a host's own spaces, every category. */
export const HOME_CATEGORY_TILES: StripTile[] = ['all', 'airbnb', 'hotel', 'venue', 'office', 'shop', 'property'].map(categoryTile);

/** The tile a search is showing, or '' when it is not one of them (an old link to a bare category). */
export function selectedTile(category: string, path: readonly string[]): string {
  const tile = ALL_PICKER_TILES.find((option) => option.category === category
    && option.path.every((value, index) => path[index] === value)
    && (option.path.length > 0 || !path.length || category === 'all'));
  return tile ? tile.value : '';
}

/**
 * A drill-down option's photo, by its step and value. Typed by StepKey, so a
 * new step cannot be added without deciding what its tiles show. Office and
 * shop types share the `subtype` step key, and no value belongs to both.
 */
const STEP_IMAGES: Record<StepKey, Record<string, string>> = {
  purpose: {
    buy: '/assets/property-home.jpg',
    rent: '/assets/categories/property-rent.jpg',
  },
  type: {
    apartment: '/assets/categories/type-apartment.jpg',
    house: '/assets/property-home.jpg',
    bungalow: '/assets/categories/type-bungalow.jpg',
    maisonette: '/assets/categories/type-maisonette.jpg',
    townhouse: '/assets/categories/type-townhouse.jpg',
    villa: '/assets/categories/type-villa.jpg',
  },
  beds: {
    bedsitter: '/assets/categories/beds-bedsitter.jpg',
    studio: '/assets/categories/beds-studio.jpg',
    1: '/assets/categories/beds-1.jpg',
    2: '/assets/categories/beds-2.jpg',
    3: '/assets/categories/beds-3.jpg',
    4: '/assets/categories/beds-4.jpg',
    5: '/assets/categories/beds-5.jpg',
  },
  subtype: {
    private_office: '/assets/categories/office-private.jpg',
    shared_office: '/assets/categories/office-shared.jpg',
    serviced_office: '/assets/categories/office-serviced.jpg',
    coworking_desk: '/assets/categories/office-coworking.jpg',
    meeting_room: '/assets/categories/office-meeting.jpg',
    street_front_shop: '/assets/categories/shop-streetfront.jpg',
    mall_unit: '/assets/categories/shop-mall.jpg',
    showroom: '/assets/categories/shop-showroom.jpg',
    studio: '/assets/categories/shop-studio.jpg',
  },
};

export const stepImage = (stepKey: string, value: string): string | undefined => (STEP_IMAGES[stepKey as StepKey] || {})[value];
