import type { Fields } from '../listWizard/formState';
import { loadGoogleMaps } from './maps';

// What the host's location picker needs that is not the map itself: the pin as
// the wizard stores it, Kenya's bounds, and reading a place's address parts.
// Kept free of the Maps SDK so it can be tested directly.

/** Kenya, generously bounded — the same rule the server enforces (listingRoutes.js). */
export const KENYA_BOUNDS = { minLat: -5.2, maxLat: 5.8, minLng: 33.5, maxLng: 42.2 };

export const insideKenya = (lat: number, lng: number): boolean => Number.isFinite(lat) && Number.isFinite(lng)
  && lat >= KENYA_BOUNDS.minLat && lat <= KENYA_BOUNDS.maxLat
  && lng >= KENYA_BOUNDS.minLng && lng <= KENYA_BOUNDS.maxLng;

/** Where the host says the property is. */
export interface Pin {
  lat: number;
  lng: number;
  /** Google's id for the place, when the pin came from a search result. */
  placeId: string | null;
  /** The address Google gives for the point; shown back to the host. */
  address: string | null;
}

/** The general area, for the neighbourhood and city boxes. */
export interface Area { neighbourhood: string; city: string; country: string }

/**
 * The wizard keeps the pin in `fields`, like every other control, so a draft
 * saves and restores it with no special handling.
 */
export const PIN_FIELD_IDS = {
  lat: 'location-lat',
  lng: 'location-lng',
  placeId: 'location-place-id',
  address: 'location-address',
} as const;

/** The pin in a form's fields, or null when the property has not been pinned. */
export function pinFromFields(fields: Fields): Pin | null {
  const value = (id: string) => (typeof fields[id] === 'string' ? (fields[id] as string) : '');
  const lat = Number(value(PIN_FIELD_IDS.lat));
  const lng = Number(value(PIN_FIELD_IDS.lng));
  if (!value(PIN_FIELD_IDS.lat) || !value(PIN_FIELD_IDS.lng) || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng, placeId: value(PIN_FIELD_IDS.placeId) || null, address: value(PIN_FIELD_IDS.address) || null };
}

/** The fields to write for a pin (every one empty when it is cleared). */
export function pinFields(pin: Pin | null): Record<string, string> {
  if (!pin) return { [PIN_FIELD_IDS.lat]: '', [PIN_FIELD_IDS.lng]: '', [PIN_FIELD_IDS.placeId]: '', [PIN_FIELD_IDS.address]: '' };
  return {
    [PIN_FIELD_IDS.lat]: String(pin.lat),
    [PIN_FIELD_IDS.lng]: String(pin.lng),
    [PIN_FIELD_IDS.placeId]: pin.placeId || '',
    [PIN_FIELD_IDS.address]: pin.address || '',
  };
}

/** What a listing sends for its pin (the server saves it to listing_locations). */
export function pinPayload(pin: Pin | null): Record<string, unknown> {
  if (!pin) return {};
  return {
    latitude: pin.lat,
    longitude: pin.lng,
    place_id: pin.placeId || null,
    formatted_address: pin.address || null,
  };
}

// ── A place's address parts ───────────────────────────────────────────────

/** One address component, in either the new (longText) or the legacy (long_name) shape. */
export interface AddressComponent {
  types?: string[] | null;
  longText?: string | null;
  shortText?: string | null;
  long_name?: string | null;
  short_name?: string | null;
}

const componentText = (component: AddressComponent): string => String(component.longText || component.long_name || '').trim();

/** "Nairobi County" → "Nairobi": a Kenyan county is the city people name. */
const withoutCounty = (value: string): string => value.replace(/\s+county$/i, '').trim();

/**
 * The neighbourhood, city and country of a place, from the address components
 * Google returns. Kenyan addresses usually give the estate as `neighborhood`
 * or a sublocality and the city as `locality`; the county is the fallback.
 */
export function areaFromComponents(components: AddressComponent[] | null | undefined): Area {
  const list = Array.isArray(components) ? components : [];
  const pick = (...types: string[]): string => {
    for (const type of types) {
      const match = list.find((component) => Array.isArray(component.types) && component.types.includes(type));
      const value = match ? componentText(match) : '';
      if (value) return value;
    }
    return '';
  };
  const city = withoutCounty(pick('locality', 'postal_town', 'administrative_area_level_2', 'administrative_area_level_1'));
  const neighbourhood = pick('neighborhood', 'sublocality_level_1', 'sublocality', 'administrative_area_level_3', 'route');
  return {
    neighbourhood: neighbourhood === city ? '' : neighbourhood,
    city,
    country: pick('country') || 'Kenya',
  };
}

/**
 * What the neighbourhood and city boxes become when a pin is placed.
 *
 * Picking a place from the search is the host saying where the property is, so
 * it fills both boxes. Dragging the pin fills only what is still empty, so
 * words the host typed are never overwritten under their hands. Commas would
 * break location_text ("Westlands, Nairobi"), so they become spaces.
 */
export function areaUpdate(
  current: { neighbourhood: string; city: string },
  area: Area | null,
  options: { chosen: boolean },
): { neighbourhood: string; city: string } {
  const take = (value: string, existing: string) => (
    (options.chosen || !existing.trim()) && value ? value.replace(/,/g, ' ') : existing
  );
  return {
    neighbourhood: take(area ? area.neighbourhood : '', current.neighbourhood),
    city: take(area ? area.city : '', current.city),
  };
}

// ── The Maps libraries the picker needs ───────────────────────────────────

interface PlacesLibrary {
  PlaceAutocompleteElement?: new (options: Record<string, unknown>) => HTMLElement;
}

interface MapsGlobal {
  maps?: {
    places?: PlacesLibrary;
    importLibrary?: (name: string) => Promise<unknown>;
  };
}

/**
 * The Maps SDK, with the Places library ready. Resolves null (never throws)
 * when no key is configured or the script cannot load, so the picker can say
 * so instead of breaking the step.
 */
export async function loadPlaces(): Promise<PlacesLibrary | null> {
  const ok = await loadGoogleMaps();
  if (!ok) return null;
  const maps = (window as unknown as MapsGlobal).maps || (window as unknown as { google?: MapsGlobal }).google?.maps;
  if (!maps) return null;
  if (maps.places && maps.places.PlaceAutocompleteElement) return maps.places;
  // Loaded without the library (or an older bootstrap): ask for it by name.
  if (maps.importLibrary) {
    try {
      const library = await maps.importLibrary('places');
      return (library as PlacesLibrary) || maps.places || null;
    } catch {
      return maps.places || null;
    }
  }
  return maps.places || null;
}
