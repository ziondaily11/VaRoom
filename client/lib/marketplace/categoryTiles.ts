import { CATEGORY_LABELS, OFFICE_SHOP } from './marketplace';

// The Marketplace picker's tiles and their photos.
//
// The top row is not one tile per listing category: Shops and Offices are
// joined into one tile (as onboarding shows them), and Property is split into
// Buy and Rent, so a guest names what they want in one tap instead of two.
// Each tile still resolves to a real search — a category and, for Buy and
// Rent, the purpose step already chosen — so the address, the breadcrumb and
// the query are unchanged.

/** A tile in the top row: what it shows, and the search it stands for. */
export interface PickerTile {
  /** Its own key, which is also the selected-tile check. */
  value: string;
  label: string;
  image?: string;
  category: string;
  /** The drill-down steps the tile has already chosen (Buy and Rent). */
  path: string[];
}

export const PICKER_TILES: PickerTile[] = [
  { value: 'all', label: 'All', category: 'all', path: [] },
  { value: 'airbnb', label: CATEGORY_LABELS.airbnb, image: '/assets/bnb.jpg', category: 'airbnb', path: [] },
  { value: 'hotel', label: CATEGORY_LABELS.hotel, image: '/assets/hote.jpg', category: 'hotel', path: [] },
  { value: 'venue', label: CATEGORY_LABELS.venue, image: '/assets/event.jpg', category: 'venue', path: [] },
  { value: OFFICE_SHOP, label: 'Shops & offices', image: '/assets/officea.jpg', category: OFFICE_SHOP, path: [] },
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
 * A drill-down option's photo, by its step and value. The shop types and the
 * bedroom counts have none yet and show as plain tiles.
 */
const STEP_IMAGES: Record<string, Record<string, string>> = {
  purpose: { buy: '/assets/property-home.jpg', rent: '/assets/categories/property-rent.jpg' },
  type: {
    apartment: '/assets/categories/type-apartment.jpg',
    house: '/assets/property-home.jpg',
    bungalow: '/assets/categories/type-bungalow.jpg',
    maisonette: '/assets/categories/type-maisonette.jpg',
    townhouse: '/assets/categories/type-townhouse.jpg',
    villa: '/assets/categories/type-villa.jpg',
  },
  subtype: {
    private_office: '/assets/categories/office-private.jpg',
    shared_office: '/assets/categories/office-shared.jpg',
    serviced_office: '/assets/categories/office-serviced.jpg',
    coworking_desk: '/assets/categories/office-coworking.jpg',
    meeting_room: '/assets/categories/office-meeting.jpg',
  },
};

export const stepImage = (stepKey: string, value: string): string | undefined => (STEP_IMAGES[stepKey] || {})[value];
