import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatDistanceMeters, type DistanceUnit } from '@/lib/distance';

export interface RiderLocation {
  id: string;
  room_id?: string;
  user_id?: string | null;
  member_id?: string | null;
  rider_name: string;
  latitude: number;
  longitude: number;
  updated_at: string;
  distance_meters?: number;
  is_leader?: boolean;
}

interface RideLiveMapProps {
  locations: RiderLocation[];
  distanceUnit?: DistanceUnit;
  routeCoordinates?: [number, number][];
  destination?: { latitude: number; longitude: number } | null;
}

interface RiderGroup {
  key: string;
  riders: RiderLocation[];
  latitude: number;
  longitude: number;
}

const RIDER_COLORS = [
  '#16a34a', '#2563eb', '#9333ea', '#ea580c',
  '#db2777', '#0891b2', '#ca8a04', '#4f46e5',
];
const RIDER_COLOCATION_RADIUS_METERS = 20;

function getRiderColor(riderName: string) {
  let hash = 0;
  for (let i = 0; i < riderName.length; i += 1) {
    hash = (hash * 31 + riderName.charCodeAt(i)) >>> 0;
  }
  return RIDER_COLORS[hash % RIDER_COLORS.length];
}

function distanceBetweenMeters(first: RiderLocation, second: RiderLocation): number {
  const earthRadiusMeters = 6_371_000;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = toRadians(second.latitude - first.latitude);
  const longitudeDelta = toRadians(second.longitude - first.longitude);
  const firstLatitude = toRadians(first.latitude);
  const secondLatitude = toRadians(second.latitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(firstLatitude) * Math.cos(secondLatitude) *
    Math.sin(longitudeDelta / 2) ** 2;
  return 2 * earthRadiusMeters * Math.atan2(
    Math.sqrt(haversine),
    Math.sqrt(1 - haversine),
  );
}

function groupNearbyRiders(locations: RiderLocation[]): RiderGroup[] {
  const parents = locations.map((_, index) => index);
  const findRoot = (index: number): number => {
    if (parents[index] !== index) parents[index] = findRoot(parents[index]);
    return parents[index];
  };
  const join = (first: number, second: number) => {
    const firstRoot = findRoot(first);
    const secondRoot = findRoot(second);
    if (firstRoot !== secondRoot) parents[secondRoot] = firstRoot;
  };

  for (let first = 0; first < locations.length; first += 1) {
    for (let second = first + 1; second < locations.length; second += 1) {
      if (distanceBetweenMeters(locations[first], locations[second]) <= RIDER_COLOCATION_RADIUS_METERS) {
        join(first, second);
      }
    }
  }

  const groups = new Map<number, RiderLocation[]>();
  locations.forEach((rider, index) => {
    const root = findRoot(index);
    const group = groups.get(root) ?? [];
    group.push(rider);
    groups.set(root, group);
  });

  return Array.from(groups.values()).map((riders) => ({
    key: riders.map((rider) => rider.id).sort().join('-'),
    riders,
    latitude: riders.reduce((total, rider) => total + rider.latitude, 0) / riders.length,
    longitude: riders.reduce((total, rider) => total + rider.longitude, 0) / riders.length,
  }));
}

const RIDER_ICON_CACHE = new Map<string, L.DivIcon>();

function createRiderIcon(color: string, count = 1) {
  const key = `${color}|${count}`;
  const cached = RIDER_ICON_CACHE.get(key);
  if (cached) return cached;

  const size = count > 1 ? 42 : 22;
  const label = count > 1 ? String(count) : '';
  const html = count > 1
    ? '<div style="width:42px;height:42px;border-radius:50%;background:#1d4ed8;border:3px solid white;box-shadow:0 2px 8px #0005;color:white;display:flex;align-items:center;justify-content:center;font:bold 14px Arial,sans-serif">' + label + '</div>'
    : '<div style="width:18px;height:18px;border-radius:50%;background:' + color + ';border:2px solid white;box-shadow:0 2px 8px #0006"></div>';

  const icon = L.divIcon({
    className: 'ridesync-rider-marker',
    html,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
  RIDER_ICON_CACHE.set(key, icon);
  return icon;
}

function createRiderPopup(riders: RiderLocation[], distanceUnit: DistanceUnit) {
  const wrapper = document.createElement('div');
  wrapper.style.minWidth = '190px';

  const heading = document.createElement('strong');
  heading.textContent = riders.length > 1 ? riders.length + ' riders in this spot' : riders[0].rider_name;
  wrapper.appendChild(heading);

  riders.forEach((rider) => {
    const row = document.createElement('div');
    row.style.marginTop = '8px';
    row.style.fontSize = '12px';

    const name = document.createElement('div');
    name.style.fontWeight = '600';
    name.textContent = rider.rider_name + (rider.is_leader ? ' · Leader' : '');

    const status = document.createElement('div');
    status.style.color = '#6b7280';
    const stale = Date.now() - new Date(rider.updated_at).getTime() >= 30_000;
    status.textContent =
      (stale ? 'GPS stale' : new Date(rider.updated_at).toLocaleTimeString()) +
      ' · Tracked: ' +
      formatDistanceMeters(rider.distance_meters ?? 0, distanceUnit);

    row.append(name, status);
    wrapper.appendChild(row);
  });

  if (riders.length > 1) {
    const note = document.createElement('p');
    note.style.color = '#6b7280';
    note.style.fontSize = '11px';
    note.textContent = 'Riders shown together are within approximately 20 metres.';
    wrapper.appendChild(note);
  }

  return wrapper;
}

function RideLiveMap({
  locations,
  distanceUnit = 'km',
  routeCoordinates = [],
  destination = null,
}: RideLiveMapProps) {
  const mapElementRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const riderMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const clusterMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const routeLineRef = useRef<L.Polyline | null>(null);
  const destinationMarkerRef = useRef<L.Marker | null>(null);
  const previousRiderIdsRef = useRef('');
  const [mapError, setMapError] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const riderGroups = useMemo(() => groupNearbyRiders(locations), [locations]);

  useEffect(() => {
    const apiKey = import.meta.env.VITE_MAPTILER_API_KEY?.trim();
    if (!apiKey) {
      setMapError('MapTiler API key is missing. Add VITE_MAPTILER_API_KEY to your environment variables.');
      return;
    }
    if (!mapElementRef.current || mapRef.current) return;

    const map = L.map(mapElementRef.current, {
      center: [19.076, 72.8777],
      zoom: 13,
      zoomControl: true,
      scrollWheelZoom: true,
    });

    L.tileLayer(
      'https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=' + encodeURIComponent(apiKey),
      {
        tileSize: 512,
        zoomOffset: -1,
        minZoom: 1,
        maxZoom: 20,
        attribution: '&copy; <a href="https://www.maptiler.com/">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      },
    ).addTo(map);

    mapRef.current = map;
    setMapReady(true);
    setMapError(null);

    const riderMarkers = riderMarkersRef.current;
    const clusterMarkers = clusterMarkersRef.current;
    const resizeFrame = window.requestAnimationFrame(() => map.invalidateSize());
    return () => {
      window.cancelAnimationFrame(resizeFrame);
      riderMarkers.clear();
      clusterMarkers.clear();
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const activeRiderIds = new Set<string>();
    const activeClusterIds = new Set<string>();

    riderGroups.forEach((group) => {
      const isCluster = group.riders.length > 1;
      const markerId = isCluster ? group.key : group.riders[0].id;
      const rider = group.riders[0];
      const allStale = group.riders.every(
        (item) => Date.now() - new Date(item.updated_at).getTime() >= 30_000,
      );
      const color = allStale ? '#6b7280' : rider.is_leader ? '#d97706' : getRiderColor(rider.rider_name);
      const marker = isCluster
        ? clusterMarkersRef.current.get(markerId)
        : riderMarkersRef.current.get(markerId);
      const icon = createRiderIcon(isCluster || allStale ? '#6b7280' : color, isCluster ? group.riders.length : 1);
      const position: L.LatLngExpression = [group.latitude, group.longitude];

      if (marker) {
        marker.setLatLng(position);
        marker.setIcon(icon);
        marker.bindPopup(createRiderPopup(group.riders, distanceUnit));
      } else {
        const newMarker = L.marker(position, { icon, title: isCluster ? group.riders.length + ' riders together' : rider.rider_name });
        newMarker.bindPopup(createRiderPopup(group.riders, distanceUnit));
        newMarker.addTo(map);
        if (isCluster) clusterMarkersRef.current.set(markerId, newMarker);
        else riderMarkersRef.current.set(markerId, newMarker);
      }

      if (isCluster) activeClusterIds.add(markerId);
      else activeRiderIds.add(markerId);
    });

    riderMarkersRef.current.forEach((marker, id) => {
      if (!activeRiderIds.has(id)) {
        marker.remove();
        riderMarkersRef.current.delete(id);
      }
    });
    clusterMarkersRef.current.forEach((marker, id) => {
      if (!activeClusterIds.has(id)) {
        marker.remove();
        clusterMarkersRef.current.delete(id);
      }
    });

    const riderIds = locations.map((rider) => rider.id).sort().join('|');
    if (locations.length > 0 && riderIds !== previousRiderIdsRef.current) {
      previousRiderIdsRef.current = riderIds;
      const bounds = L.latLngBounds(locations.map((rider) => [rider.latitude, rider.longitude] as L.LatLngTuple));
      if (locations.length === 1) map.setView(bounds.getCenter(), 15);
      else map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    }
  }, [locations, riderGroups, distanceUnit, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (routeLineRef.current) {
      routeLineRef.current.remove();
      routeLineRef.current = null;
    }
    if (routeCoordinates.length > 1) {
      routeLineRef.current = L.polyline(
        routeCoordinates.map(([latitude, longitude]) => [latitude, longitude] as L.LatLngTuple),
        { color: '#2563eb', weight: 5, opacity: 0.85, lineCap: 'round', lineJoin: 'round' },
      ).addTo(map);
    }

    if (destinationMarkerRef.current) {
      destinationMarkerRef.current.remove();
      destinationMarkerRef.current = null;
    }
    if (destination) {
      const destinationIcon = L.divIcon({
        className: 'ridesync-destination-marker',
        html: '<div style="width:20px;height:20px;border-radius:50%;background:#dc2626;border:3px solid white;box-shadow:0 2px 8px #0006"></div>',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });
      destinationMarkerRef.current = L.marker(
        [destination.latitude, destination.longitude],
        { icon: destinationIcon, title: 'Destination' },
      ).addTo(map).bindPopup('Destination');
    }
  }, [routeCoordinates, destination, mapReady]);

  return (
    <div className="relative h-full w-full min-h-[320px] overflow-hidden rounded-xl">
      <div ref={mapElementRef} className="h-full w-full min-h-[320px]" />
      {!mapReady && !mapError && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-100 text-sm text-slate-600">
          Loading map…
        </div>
      )}
      {mapError && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-100 p-6 text-center">
          <div className="max-w-sm">
            <p className="font-semibold text-slate-800">Map unavailable</p>
            <p className="mt-2 text-sm text-slate-600">{mapError}</p>
            <p className="mt-2 text-xs text-slate-500">Check your MapTiler key and allowed website domains.</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default memo(RideLiveMap);
