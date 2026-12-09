'use client';

import { useEffect, useRef, useState, useCallback } from 'react';

// ─── Type Definitions ────────────────────────────────────────

interface MapMarker {
  lat: number;
  lng: number;
  name: string;
  rating?: number;
  user_ratings_total?: number;
  price_level?: number;
  address?: string;
  place_id?: string;
  open_now?: boolean;
  types?: string[];
  marker_type?: 'origin' | 'destination';
}

interface MapRoute {
  polyline: string;
  duration: string;
  distance: string;
  mode?: string;
}

export interface MapData {
  center: { lat: number; lng: number };
  zoom: number;
  markers: MapMarker[];
  route?: MapRoute;
}

// ─── Parse map_data from agent content ──────────────────────

/**
 * Detect and parse map_data from message content.
 * Pattern: <!--MAP_DATA:{...}-->  (similar to SHOP_DATA pattern)
 * Also supports direct object in content.map_data.
 */
export function parseMapData(content: string): MapData | null {
  if (!content || typeof content !== 'string') return null;

  const marker = '<!--MAP_DATA:';
  if (!content.includes(marker)) return null;

  try {
    const start = content.indexOf(marker) + marker.length;
    const end = content.indexOf('-->', start);
    if (end === -1) return null;
    const json = content.substring(start, end);
    const data = JSON.parse(json);
    if (data?.center && Array.isArray(data.markers)) {
      return data as MapData;
    }
  } catch {
    // not valid map data
  }
  return null;
}

// ─── Google Maps Script Loader ──────────────────────────────

// 키는 .env.local 에서 (공개 저장소에 키를 두지 않는다 — 2026-11-19). 빌드/기동 시 인라인된다.
const GOOGLE_MAPS_API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '';

let _loadPromise: Promise<void> | null = null;

function loadGoogleMapsScript(): Promise<void> {
  if ((window as any).google?.maps) return Promise.resolve();
  if (_loadPromise) return _loadPromise;

  _loadPromise = new Promise((resolve, reject) => {
    if (!GOOGLE_MAPS_API_KEY) {
      reject(new Error('지도 키가 설정되지 않았습니다 (NEXT_PUBLIC_GOOGLE_MAPS_API_KEY)'));
      return;
    }
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${GOOGLE_MAPS_API_KEY}&libraries=geometry&language=ko`;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = (e) => reject(new Error(`Google Maps script load failed: ${e}`));
    document.head.appendChild(script);
  });
  return _loadPromise;
}

// ─── Polyline Decoder ───────────────────────────────────────

function decodePolyline(encoded: string): { lat: number; lng: number }[] {
  const points: { lat: number; lng: number }[] = [];
  let index = 0, lat = 0, lng = 0;

  while (index < encoded.length) {
    let b, shift = 0, result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0; result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

// ─── MapRenderer Component ──────────────────────────────────

export default function MapRenderer({ data }: { data: MapData }) {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const initMap = useCallback(() => {
    if (!mapRef.current || !(window as any).google?.maps) return;

    const google = (window as any).google;
    const map = new google.maps.Map(mapRef.current, {
      center: data.center,
      zoom: data.zoom || 14,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: true,
      zoomControl: true,
      styles: [
        // Dark mode for consistency with dark UI
        { elementType: 'geometry', stylers: [{ color: '#1a1a2e' }] },
        { elementType: 'labels.text.stroke', stylers: [{ color: '#1a1a2e' }] },
        { elementType: 'labels.text.fill', stylers: [{ color: '#8892b0' }] },
        { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#2d2d44' }] },
        { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#9ca5b3' }] },
        { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0e1626' }] },
        { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#1f2233' }] },
        { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#75879d' }] },
        { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#1a2e1a' }] },
      ],
    });

    mapInstanceRef.current = map;
    const bounds = new google.maps.LatLngBounds();

    // ── Markers ──
    data.markers.forEach((m) => {
      const position = { lat: m.lat, lng: m.lng };
      bounds.extend(position);

      // Different pin colors for origin/destination
      let icon: any = undefined;
      if (m.marker_type === 'origin') {
        icon = { url: 'https://maps.google.com/mapfiles/ms/icons/green-dot.png' };
      } else if (m.marker_type === 'destination') {
        icon = { url: 'https://maps.google.com/mapfiles/ms/icons/red-dot.png' };
      }

      const marker = new google.maps.Marker({
        position,
        map,
        title: m.name,
        icon,
        animation: google.maps.Animation.DROP,
      });

      // InfoWindow
      const priceIcons = '💰'.repeat(m.price_level || 0);
      const ratingStr = m.rating ? `⭐ ${m.rating}${m.user_ratings_total ? ` (${m.user_ratings_total})` : ''}` : '';
      const statusStr = m.open_now === true ? '<span style="color:#4ade80">영업중</span>' :
                        m.open_now === false ? '<span style="color:#f87171">영업종료</span>' : '';

      const infoContent = `
        <div style="font-family:sans-serif;max-width:250px;color:#1a1a2e">
          <h3 style="margin:0 0 4px;font-size:14px;font-weight:600">${m.name}</h3>
          <div style="font-size:12px;color:#555;margin-bottom:2px">${ratingStr} ${priceIcons}</div>
          ${m.address ? `<div style="font-size:11px;color:#777;margin-bottom:2px">📍 ${m.address}</div>` : ''}
          ${statusStr ? `<div style="font-size:11px">${statusStr}</div>` : ''}
          ${m.place_id ? `<a href="https://www.google.com/maps/place/?q=place_id:${m.place_id}" target="_blank" rel="noopener" style="font-size:11px;color:#6366f1">Google Maps에서 보기</a>` : ''}
        </div>
      `;

      const infoWindow = new google.maps.InfoWindow({ content: infoContent });
      marker.addListener('click', () => {
        infoWindow.open(map, marker);
      });
    });

    // ── Route Polyline ──
    if (data.route?.polyline) {
      const path = decodePolyline(data.route.polyline);
      path.forEach((p) => bounds.extend(p));

      new google.maps.Polyline({
        path,
        map,
        strokeColor: '#6366f1',
        strokeOpacity: 0.8,
        strokeWeight: 4,
      });
    }

    // Fit bounds if multiple points
    if (data.markers.length > 1 || data.route?.polyline) {
      map.fitBounds(bounds, { top: 30, right: 30, bottom: 30, left: 30 });
    }
  }, [data]);

  useEffect(() => {
    loadGoogleMapsScript()
      .then(() => {
        setLoaded(true);
        initMap();
      })
      .catch((e) => setError(e.message));
  }, [initMap]);

  useEffect(() => {
    if (loaded) initMap();
  }, [loaded, initMap]);

  if (error) {
    return (
      <div className="rounded-lg border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-400">
        지도를 불러올 수 없습니다: {error}
      </div>
    );
  }

  return (
    <div className="my-3 space-y-2">
      {/* Route summary bar */}
      {data.route && (
        <div className="flex items-center gap-3 rounded-lg bg-indigo-500/10 border border-indigo-500/20 px-4 py-2 text-sm">
          <span className="text-indigo-400 font-medium">
            {data.route.mode === 'driving' ? '🚗' : data.route.mode === 'walking' ? '🚶' : data.route.mode === 'bicycling' ? '🚲' : '🚇'}
          </span>
          <span className="text-slate-300">
            🕐 <strong>{data.route.duration}</strong> · 📏 <strong>{data.route.distance}</strong>
          </span>
        </div>
      )}

      {/* Map container */}
      <div
        ref={mapRef}
        className="w-full rounded-lg border border-slate-700/30 overflow-hidden"
        style={{ height: '350px' }}
      />

      {/* Results count */}
      {data.markers.length > 0 && !data.route && (
        <div className="text-xs text-slate-500 px-1">
          📍 {data.markers.length}곳 표시됨
        </div>
      )}
    </div>
  );
}
