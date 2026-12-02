import { CATEGORY_LABELS } from './marketplace';
import type { StepKey } from './drilldown';

// The Marketplace picker's tiles and their photos.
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

export const PICKER_TILES: PickerTile[] = [
  { value: 'all', label: 'All', image: '/assets/categories/all.jpg', category: 'all', path: [] },
  { value: 'airbnb', label: CATEGORY_LABELS.airbnb, image: '/assets/bnb.jpg', category: 'airbnb', path: [] },
  { value: 'hotel', label: CATEGORY_LABELS.hotel, image: '/assets/hote.jpg', category: 'hotel', path: [] },
  { value: 'venue', label: CATEGORY_LABELS.venue, image: '/assets/event.jpg', category: 'venue', path: [] },
  { value: 'office', label: CATEGORY_LABELS.office, image: '/assets/officea.jpg', category: 'office', path: [] },
  { value: 'shop', label: CATEGORY_LABELS.shop, image: '/assets/categories/category-shop.jpg', category: 'shop', path: [] },
  { value: 'buy', label: 'Buy', image: '/assets/property-home.jpg', category: 'property', path: ['buy'] },
  { value: 'rent', label: 'Rent', image: '/assets/categories/property-rent.jpg', category: 'property', path: ['rent'] },
];

/** The tile a search is showing, or '' when it is not one of them (an old link to a bare category). */
export function selectedTile(category: string, path: readonly string[]): string {
  const tile = PICKER_TILES.find((option) => option.category === category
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
