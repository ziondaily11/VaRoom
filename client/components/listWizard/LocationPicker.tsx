import React, { useCallback, useEffect, useRef, useState } from 'react';
import { areaFromComponents, insideKenya, loadPlaces, type AddressComponent, type Area, type Pin } from '../../lib/maps/placePicker';

// Step 2 of the wizard: the host puts the property on the map. Searching for
// the place, dragging the pin and "use my current location" all end in the
// same thing — one point, with the address Google gives for it.
//
// Guests never see this point until their booking is approved (the server
// decides: server/lib/locationAccess.js). What everyone sees is the ~1.1 km
// cell around it, so the pin has to be the property, not the street corner.
//
// Costs: the map loads once with the step, a search that is never used costs
// nothing, and a pin move is one reverse-geocode call.

export type PickerStatus = 'loading' | 'ready' | 'unavailable';

interface MapsListener { remove(): void }
interface LatLngLike { lat: number | (() => number); lng: number | (() => number) }
interface GoogleMarker {
  setPosition(position: { lat: number; lng: number }): void;
  setMap(map: object | null): void;
  addListener(event: string, handler: () => void): MapsListener;
  getPosition(): LatLngLike | null;
}
interface GoogleMap {
  setCenter(center: unknown): void;
  setZoom(zoom: number): void;
  panTo(center: { lat: number; lng: number }): void;
  addListener(event: string, handler: (event: { latLng?: LatLngLike | null }) => void): MapsListener;
}
interface GeocodeResult {
  formatted_address?: string;
  address_components?: AddressComponent[];
  geometry?: { location?: LatLngLike };
  place_id?: string;
}
interface GoogleMapsSdk {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => GoogleMap;
  Marker: new (options: Record<string, unknown>) => GoogleMarker;
  Geocoder: new () => { geocode(request: Record<string, unknown>, callback: (results: GeocodeResult[] | null, status: string) => void): void };
}

const NAIROBI = { lat: -1.286389, lng: 36.817223 };
/** Close enough to read a building. */
const PIN_ZOOM = 17;

const numberOf = (value: number | (() => number) | undefined): number => (typeof value === 'function' ? value() : Number(value));
const pointOf = (position: LatLngLike | null | undefined): { lat: number; lng: number } | null => {
  if (!position) return null;
  const lat = numberOf(position.lat);
  const lng = numberOf(position.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
};

function mapsSdk(): GoogleMapsSdk | null {
  const w = window as unknown as { google?: { maps?: GoogleMapsSdk } };
  return (w.google && w.google.maps) || null;
}

export interface LocationPickerProps {
  /** The pin as the form holds it, or null until the property is pinned. */
  pin: Pin | null;
  /** Where to look first when nothing is pinned yet ("Westlands, Nairobi"). */
  areaQuery: string | null;
  /**
   * A new pin. `chosen` is true when the host picked a place from the search,
   * which is an explicit statement of the area; a dragged pin only fills the
   * neighbourhood and city boxes that are still empty.
   */
  onPick: (pin: Pin, area: Area | null, options: { chosen: boolean }) => void;
  onStatus?: (status: PickerStatus) => void;
  /** Shown under the help text (the step's own validation message). */
  alert?: string | null;
}

export default function LocationPicker({ pin, areaQuery, onPick, onStatus, alert }: LocationPickerProps) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLDivElement | null>(null);
  const map = useRef<GoogleMap | null>(null);
  const marker = useRef<GoogleMarker | null>(null);
  const geocoder = useRef<{ geocode(request: Record<string, unknown>, callback: (results: GeocodeResult[] | null, status: string) => void): void } | null>(null);
  const [status, setStatus] = useState<PickerStatus>('loading');
  const [notice, setNotice] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [hasElement, setHasElement] = useState(false);

  // The latest values for the map's own listeners, which are attached once.
  const latest = useRef({ pin, areaQuery, onPick });
  latest.current = { pin, areaQuery, onPick };

  useEffect(() => { if (onStatus) onStatus(status); }, [status, onStatus]);

  /** Commits a point: the marker, the map and the form. */
  const place = useCallback((point: { lat: number; lng: number }, found: { address?: string | null; placeId?: string | null; components?: AddressComponent[] | null } | null, chosen: boolean) => {
    if (!insideKenya(point.lat, point.lng)) {
      setNotice('That point is outside Kenya. Search for the property, or drag the pin onto it.');
      return;
    }
    setNotice(null);
    const sdk = mapsSdk();
    if (sdk && map.current) {
      if (marker.current) marker.current.setPosition(point);
      else {
        marker.current = new sdk.Marker({ position: point, map: map.current, draggable: true, title: 'Drag onto the property' });
        marker.current.addListener('dragend', () => {
          const dropped = pointOf(marker.current && marker.current.getPosition());
          if (dropped) place(dropped, null, false);
        });
      }
      map.current.panTo(point);
    }
    const commit = (address: string | null, components: AddressComponent[] | null, placeId: string | null) => {
      const area = components ? areaFromComponents(components) : null;
      latest.current.onPick({ lat: point.lat, lng: point.lng, placeId, address }, area, { chosen });
    };
    if (found && (found.address || found.components)) {
      commit(found.address || null, found.components || null, found.placeId || null);
      return;
    }
    // Dragged or clicked: ask Google what is there, so the host sees an address.
    if (!geocoder.current) { commit(null, null, null); return; }
    geocoder.current.geocode({ location: point, region: 'ke' }, (results, geocodeStatus) => {
      const first = geocodeStatus === 'OK' && results && results[0] ? results[0] : null;
      commit(first ? first.formatted_address || null : null, first ? first.address_components || null : null, first ? first.place_id || null : null);
    });
  }, []);

  // One map, built once: the step re-renders on every keystroke in the boxes above.
  useEffect(() => {
    let cancelled = false;
    const listeners: MapsListener[] = [];
    void loadPlaces().then((places) => {
      const sdk = mapsSdk();
      const canvas = mapRef.current;
      if (cancelled) return;
      if (!sdk || !canvas) { setStatus('unavailable'); return; }
      const start = latest.current.pin;
      map.current = new sdk.Map(canvas, {
        center: start ? { lat: start.lat, lng: start.lng } : NAIROBI,
        zoom: start ? PIN_ZOOM : 12,
        disableDefaultUI: true,
        zoomControl: true,
        fullscreenControl: true,
        gestureHandling: 'greedy',
        clickableIcons: false,
      });
      geocoder.current = new sdk.Geocoder();
      setStatus('ready');

      if (start) {
        marker.current = new sdk.Marker({ position: { lat: start.lat, lng: start.lng }, map: map.current, draggable: true, title: 'Drag onto the property' });
        listeners.push(marker.current.addListener('dragend', () => {
          const dropped = pointOf(marker.current && marker.current.getPosition());
          if (dropped) place(dropped, null, false);
        }));
      } else if (latest.current.areaQuery) {
        // Start where the host says the area is, so the first look is useful.
        geocoder.current.geocode({ address: latest.current.areaQuery, region: 'ke' }, (results, geocodeStatus) => {
          const found = geocodeStatus === 'OK' && results && results[0] ? pointOf(results[0].geometry && results[0].geometry.location) : null;
          if (!cancelled && found && map.current) { map.current.setCenter(found); map.current.setZoom(14); }
        });
      }

      listeners.push(map.current.addListener('click', (event) => {
        const clicked = pointOf(event && event.latLng);
        if (clicked) place(clicked, null, false);
      }));

      // The search box. Without it (an older SDK) the plain input below
      // geocodes what the host types, which reaches the same place.
      const container = searchRef.current;
      if (places && places.PlaceAutocompleteElement && container) {
        try {
          const element = new places.PlaceAutocompleteElement({ includedRegionCodes: ['ke'] }) as HTMLElement & { id?: string };
          element.id = 'location-pin-autocomplete';
          element.setAttribute('aria-label', 'Search for the property');
          container.appendChild(element);
          setHasElement(true);
          element.addEventListener('gmp-select', (event: Event) => {
            const prediction = (event as unknown as { placePrediction?: { toPlace(): { fetchFields(request: { fields: string[] }): Promise<unknown> } & Record<string, unknown> } }).placePrediction;
            if (!prediction) return;
            const chosenPlace = prediction.toPlace();
            void chosenPlace.fetchFields({ fields: ['location', 'formattedAddress', 'addressComponents', 'id'] }).then(() => {
              const point = pointOf(chosenPlace.location as LatLngLike | null);
              if (!point) return;
              place(point, {
                address: (chosenPlace.formattedAddress as string | null) || null,
                components: (chosenPlace.addressComponents as AddressComponent[] | null) || null,
                placeId: (chosenPlace.id as string | null) || null,
              }, true);
              if (map.current) map.current.setZoom(PIN_ZOOM);
            });
          });
        } catch {
          setHasElement(false);
        }
      }
    });
    return () => {
      cancelled = true;
      listeners.forEach((listener) => listener.remove());
      if (marker.current) { marker.current.setMap(null); marker.current = null; }
      map.current = null;
      geocoder.current = null;
    };
  }, [place]);

  // A pin restored from a draft, or cleared, after the map was built.
  useEffect(() => {
    const sdk = mapsSdk();
    if (!sdk || !map.current || status !== 'ready') return;
    if (!pin) {
      if (marker.current) { marker.current.setMap(null); marker.current = null; }
      return;
    }
    const current = pointOf(marker.current && marker.current.getPosition());
    if (current && Math.abs(current.lat - pin.lat) < 1e-9 && Math.abs(current.lng - pin.lng) < 1e-9) return;
    if (marker.current) marker.current.setPosition({ lat: pin.lat, lng: pin.lng });
    else {
      marker.current = new sdk.Marker({ position: { lat: pin.lat, lng: pin.lng }, map: map.current, draggable: true, title: 'Drag onto the property' });
      marker.current.addListener('dragend', () => {
        const dropped = pointOf(marker.current && marker.current.getPosition());
        if (dropped) place(dropped, null, false);
      });
    }
    map.current.setCenter({ lat: pin.lat, lng: pin.lng });
  }, [pin, status, place]);

  /** Types a search when there is no search element: geocode the words. */
  const searchTyped = (value: string) => {
    const query = value.trim();
    if (!query || !geocoder.current) return;
    setNotice(null);
    geocoder.current.geocode({ address: /kenya/i.test(query) ? query : `${query}, Kenya`, region: 'ke' }, (results, geocodeStatus) => {
      const first = geocodeStatus === 'OK' && results && results[0] ? results[0] : null;
      const point = first ? pointOf(first.geometry && first.geometry.location) : null;
      if (!point) { setNotice(`We couldn't find “${query}”. Try the estate, road or building name.`); return; }
      place(point, { address: first?.formatted_address || null, components: first?.address_components || null, placeId: first?.place_id || null }, true);
      if (map.current) map.current.setZoom(PIN_ZOOM);
    });
  };

  const useMyLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setNotice('This browser cannot share your location. Search for the property instead.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        place({ lat: position.coords.latitude, lng: position.coords.longitude }, null, false);
      },
      () => {
        setLocating(false);
        setNotice('We could not get your location. Allow it in your browser, or search for the property.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  return (
    <div className="field lw-pin">
      <label htmlFor="location-pin-search">Pin the property on the map</label>
      <p className="lw-pin-help">
        Search for the building, estate or road, then drag the pin onto the property. Guests see only
        the general area — the exact location is shared once you approve their booking.
      </p>
      <div className="lw-pin-search" ref={searchRef}>
        {!hasElement && (
          <input
            type="text" id="location-pin-search" placeholder="e.g. Rose Avenue, Kilimani" autoComplete="off"
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); searchTyped(event.currentTarget.value); } }}
            onBlur={(event) => { if (!pin && event.currentTarget.value.trim()) searchTyped(event.currentTarget.value); }}
          />
        )}
      </div>
      <div className={`lw-pin-map${status === 'ready' ? ' is-ready' : ''}`} ref={mapRef} data-pinned={pin ? 'yes' : 'no'}>
        {status !== 'ready' && (
          <p className="lw-pin-map-state">
            {status === 'loading' ? 'Loading the map…' : 'The map is unavailable right now, so the property cannot be pinned. Please try again shortly.'}
          </p>
        )}
      </div>
      <div className="lw-pin-foot">
        <button type="button" className="lw-pin-locate" onClick={useMyLocation} disabled={status !== 'ready' || locating}>
          {locating ? 'Finding you…' : 'Use my current location'}
        </button>
        <span className={`lw-pin-state${pin ? ' is-set' : ''}`}>
          {pin ? (pin.address || `Pinned at ${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}`) : 'Not pinned yet'}
        </span>
      </div>
      {(notice || alert) && <p className="lw-pin-alert">{notice || alert}</p>}
    </div>
  );
}
