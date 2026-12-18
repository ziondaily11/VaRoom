import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { loadGoogleMaps, NAIROBI } from '../../lib/maps/maps';
import MapIllustration from '../maps/MapIllustration';
import { LOCATION_PANEL_STYLES } from '../maps/locationStyles';
import { openingCenter, type MapPin } from '../../lib/marketplace/mapPins';
import type { ViewerPoint } from '../../lib/marketplace/nearMe';

// The Marketplace's map of the spaces in a search.
//
// The markers are React elements, not Google's own: they are portalled into
// one overlay pane, and Google's draw loop writes their positions straight
// onto the nodes through refs. So panning and zooming cost no React render at
// all, while every marker stays an ordinary <button> that Tab reaches and a
// screen reader announces.
//
// The element handed to google.maps.Map is always a leaf: the Map constructor
// empties the element it is given, and React's next commit then fails on the
// children it thinks are still there, which tore down /list once (PR #833).
// Everything this component draws is a sibling of that element.
//
// Without an API key, or if the SDK cannot load, the drawn map stays with
// "Live map coming soon" — the same fallback as the listing map — and the
// spaces beside it are unaffected. The drawing carries its own styles here:
// they come with the map card and the /map page, and neither is on this page,
// so without them the fallback had no colours, no fill and a notice adrift.

interface MapsListener { remove(): void }
interface LatLngLike { lat: number; lng: number }
interface GoogleMap {
  setCenter(center: LatLngLike): void;
  setZoom(zoom: number): void;
  fitBounds(bounds: object, padding?: number | object): void;
  addListener(event: string, handler: () => void): MapsListener;
}
interface Pixel { x: number; y: number }
interface OverlayInstance {
  setMap(map: object | null): void;
  getPanes(): { overlayMouseTarget: HTMLElement } | null;
  getProjection(): { fromLatLngToDivPixel(point: object): Pixel | null } | null;
  onAdd?: () => void;
  draw?: () => void;
  onRemove?: () => void;
}
interface GoogleMapsSdk {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => GoogleMap;
  OverlayView: new () => OverlayInstance;
  LatLng: new (lat: number, lng: number) => object;
  LatLngBounds: new (sw: object, ne: object) => object;
}

function mapsSdk(): GoogleMapsSdk | null {
  const w = window as unknown as { google?: { maps?: GoogleMapsSdk } };
  const maps = (w.google && w.google.maps) || null;
  return maps && typeof maps.Map === 'function' && typeof maps.OverlayView === 'function' ? maps : null;
}

type LiveState = 'pending' | 'live' | 'unavailable';

/** The zoom a single cell is shown at (a ~1.1 km cell fills a sensible part of the map). */
const CELL_ZOOM = 14;
/** Opening zoom when there is nothing to fit (no pins, no position). */
const WIDE_ZOOM = 11;

export interface MarketplaceMapProps {
  /** One marker per cell. */
  pins: MapPin[];
  /** The marker drawn as chosen, by its cell key. */
  selectedKey: string | null;
  /** The viewer's own position, when Near me is on; shown as a dot, never a marker. */
  near: ViewerPoint | null;
  /** Changes when the search does: the view then fits the new places. */
  fitKey: string;
  /**
   * A place to open on instead of fitting every marker: the custom filter's
   * small map centres on the featured place, with its neighbours around it.
   */
  focus?: ViewerPoint | null;
  onPick: (pin: MapPin) => void;
}

export default function MarketplaceMap({ pins, selectedKey, near, fitKey, focus = null, onPick }: MarketplaceMapProps) {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [live, setLive] = useState<LiveState>('pending');
  // The overlay's own element, once Google has put it in a pane: the portal's host.
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const mapRef = useRef<GoogleMap | null>(null);
  const overlayRef = useRef<OverlayInstance | null>(null);
  // Each marker's node, and the viewer's dot, so draw() can place them without a render.
  const nodes = useRef(new Map<string, HTMLElement>());
  const dotRef = useRef<HTMLDivElement | null>(null);
  // What draw() places. A ref, because draw() is called by Google, not by React.
  const placed = useRef<{ pins: MapPin[]; near: ViewerPoint | null; focus: ViewerPoint | null }>({ pins, near, focus });
  placed.current = { pins, near, focus };

  // The map itself: made once, and kept for as long as the map is open.
  useEffect(() => {
    let cancelled = false;
    let tiles: MapsListener | null = null;
    loadGoogleMaps().then((ok) => {
      const sdk = mapsSdk();
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      if (!ok || !sdk) { setLive('unavailable'); return; }
      const center = placed.current.focus || openingCenter(placed.current.pins, placed.current.near) || NAIROBI;
      const map = new sdk.Map(canvas, {
        center,
        zoom: placed.current.focus || placed.current.near || placed.current.pins.length ? CELL_ZOOM - 1 : WIDE_ZOOM,
        disableDefaultUI: true,
        zoomControl: true,
        gestureHandling: 'greedy',
        clickableIcons: false,
      });
      mapRef.current = map;
      tiles = map.addListener('tilesloaded', () => { if (!cancelled) setLive('live'); });

      // One overlay pane holds every marker. Google moves the pane as the map
      // moves; draw() only has to say where each marker sits inside it.
      const overlay = new sdk.OverlayView();
      const element = document.createElement('div');
      element.className = 'mkt-map-layer';
      overlay.onAdd = () => {
        const panes = overlay.getPanes();
        if (panes) panes.overlayMouseTarget.appendChild(element);
        setLayer(element);
      };
      overlay.draw = () => {
        const projection = overlay.getProjection();
        if (!projection) return;
        // A marker's own size is not known here, so it is anchored in its own
        // percentages: a pill sits centred above its point, the dot on it.
        const place = (node: HTMLElement | null | undefined, point: LatLngLike, anchorY: string) => {
          if (!node) return;
          const at = projection.fromLatLngToDivPixel(new sdk.LatLng(point.lat, point.lng));
          if (!at) return;
          node.style.transform = `translate(calc(${Math.round(at.x)}px - 50%), calc(${Math.round(at.y)}px - ${anchorY}))`;
        };
        placed.current.pins.forEach((pin) => place(nodes.current.get(pin.key), pin, '100%'));
        if (placed.current.near) place(dotRef.current, placed.current.near, '50%');
      };
      overlay.onRemove = () => {
        element.remove();
        setLayer(null);
      };
      overlay.setMap(map);
      overlayRef.current = overlay;
    }).catch(() => { if (!cancelled) setLive('unavailable'); });
    return () => {
      cancelled = true;
      if (tiles) tiles.remove();
      if (overlayRef.current) overlayRef.current.setMap(null);
      overlayRef.current = null;
      mapRef.current = null;
    };
  }, []);

  // A new search: fit the view to where its places are. The view is left alone
  // for anything else, so choosing a card never moves the map under the pointer.
  useEffect(() => {
    const map = mapRef.current;
    const sdk = mapsSdk();
    if (!map || !sdk) return;
    if (focus) {
      map.setCenter(focus);
      map.setZoom(CELL_ZOOM - 1);
      return;
    }
    if (pins.length > 1) {
      const box = pins.reduce((edges, pin) => ({
        south: Math.min(edges.south, pin.lat), west: Math.min(edges.west, pin.lng),
        north: Math.max(edges.north, pin.lat), east: Math.max(edges.east, pin.lng),
      }), { south: pins[0].lat, west: pins[0].lng, north: pins[0].lat, east: pins[0].lng });
      map.fitBounds(
        new sdk.LatLngBounds(new sdk.LatLng(box.south, box.west), new sdk.LatLng(box.north, box.east)),
        64,
      );
      return;
    }
    const center = openingCenter(pins, near);
    if (!center) return;
    map.setCenter(center);
    map.setZoom(pins.length === 1 ? CELL_ZOOM : WIDE_ZOOM);
    // The view follows the search, not every pin change of the same search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // Markers that arrived (or moved) after a draw: place them without waiting
  // for the map to move again.
  useEffect(() => {
    if (overlayRef.current && overlayRef.current.draw) overlayRef.current.draw();
  }, [pins, near, layer]);

  const notice = live === 'unavailable'
    ? (
      <>
        <strong>Map preview</strong>
        <span>The live map is coming soon. This drawing is not the real streets — the spaces beside it are.</span>
      </>
    )
    : null;

  return (
    <div className="mkt-map">
      <style dangerouslySetInnerHTML={{ __html: LOCATION_PANEL_STYLES }} />
      {/* .vr-loc holds the drawing's own colours and layout; it goes no wider
          than the drawing, so Google's own map DOM is left alone. */}
      <div className="vr-loc">
        <MapIllustration exact={false} showMarker={false} notice={notice} />
      </div>
      {live !== 'unavailable' && <div className={`mkt-map-live${live === 'live' ? ' is-live' : ''}`} ref={canvasRef} />}
      {layer && createPortal(
        <>
          {pins.map((pin) => (
            <button
              key={pin.key}
              type="button"
              className={`mkt-pin${pin.key === selectedKey ? ' is-on' : ''}${pin.ids.length > 1 ? ' is-many' : ''}`}
              aria-pressed={pin.key === selectedKey}
              ref={(node) => {
                if (node) nodes.current.set(pin.key, node);
                else nodes.current.delete(pin.key);
              }}
              onClick={() => onPick(pin)}
            >
              {pin.label}
            </button>
          ))}
          {near && <div className="mkt-map-you" ref={dotRef}><span /></div>}
        </>,
        layer,
      )}
    </div>
  );
}
