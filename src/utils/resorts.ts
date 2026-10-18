import { ColorMode, ReferenceImage, ResortCluster, SkiTrackDataset, UnitSystem } from '../types/gpx';

export interface ResortDefinition {
  id: string;
  name: string;
  state: string;
  country: string;
  region: string;
  lat: number;
  lon: number;
  radiusKm: number;
}

export const KNOWN_RESORTS: ResortDefinition[] = [
  { id: 'whistler', name: 'Whistler Blackcomb', state: 'BC', country: 'Canada', region: 'Pacific Northwest', lat: 50.095, lon: -122.935, radiusKm: 11.0 },
  { id: 'hunter', name: 'Hunter Mountain', state: 'NY', country: 'USA', region: 'Northeast', lat: 42.198, lon: -74.222, radiusKm: 6.0 },
  { id: 'mammoth', name: 'Mammoth Mountain', state: 'CA', country: 'USA', region: 'West / Sierra', lat: 37.642, lon: -119.018, radiusKm: 8.5 },
  { id: 'blue-mtn', name: 'Blue Mountain Resort', state: 'PA', country: 'USA', region: 'Mid-Atlantic', lat: 40.812, lon: -75.515, radiusKm: 5.0 },
  { id: 'timberline-wv', name: 'Timberline Mountain', state: 'WV', country: 'USA', region: 'Mid-Atlantic', lat: 39.035, lon: -79.392, radiusKm: 4.5 },
  { id: 'canaan-valley', name: 'Canaan Valley Resort', state: 'WV', country: 'USA', region: 'Mid-Atlantic', lat: 39.000, lon: -79.435, radiusKm: 4.5 },
  { id: 'stratton', name: 'Stratton Mountain', state: 'VT', country: 'USA', region: 'Northeast', lat: 43.105, lon: -72.915, radiusKm: 6.5 },
  { id: 'mt-bachelor', name: 'Mt. Bachelor', state: 'OR', country: 'USA', region: 'Pacific Northwest', lat: 43.988, lon: -121.688, radiusKm: 7.5 },
  { id: 'sugarbush', name: 'Sugarbush Resort', state: 'VT', country: 'USA', region: 'Northeast', lat: 44.145, lon: -72.908, radiusKm: 7.5 },
  { id: 'camelback', name: 'Camelback Mountain', state: 'PA', country: 'USA', region: 'Mid-Atlantic', lat: 41.048, lon: -75.352, radiusKm: 5.0 },
  { id: 'breckenridge', name: 'Breckenridge', state: 'CO', country: 'USA', region: 'Rockies', lat: 39.475, lon: -106.078, radiusKm: 7.5 },
  { id: 'vail', name: 'Vail Ski Resort', state: 'CO', country: 'USA', region: 'Rockies', lat: 39.606, lon: -106.355, radiusKm: 7.5 },
  { id: 'elk-mtn', name: 'Elk Mountain', state: 'PA', country: 'USA', region: 'Mid-Atlantic', lat: 41.720, lon: -75.558, radiusKm: 3.5 },
  { id: 'park-city', name: 'Park City Mountain', state: 'UT', country: 'USA', region: 'Rockies', lat: 40.652, lon: -111.540, radiusKm: 9.5 },
  { id: 'snowbasin', name: 'Snowbasin Resort', state: 'UT', country: 'USA', region: 'Rockies', lat: 41.194, lon: -111.872, radiusKm: 4.8 },
  { id: 'smugglers-notch', name: "Smugglers' Notch", state: 'VT', country: 'USA', region: 'Northeast', lat: 44.573, lon: -72.776, radiusKm: 6.5 },
  { id: 'killington', name: 'Killington Resort', state: 'VT', country: 'USA', region: 'Northeast', lat: 43.615, lon: -72.808, radiusKm: 8.0 },
  { id: 'keystone', name: 'Keystone Resort', state: 'CO', country: 'USA', region: 'Rockies', lat: 39.580, lon: -105.925, radiusKm: 8.0 },
  { id: 'heavenly', name: 'Heavenly Mountain', state: 'CA/NV', country: 'USA', region: 'West / Sierra', lat: 38.928, lon: -119.915, radiusKm: 8.0 },
  { id: 'northstar', name: 'Northstar California', state: 'CA', country: 'USA', region: 'West / Sierra', lat: 39.262, lon: -120.125, radiusKm: 7.0 }
];

export const REFERENCE_IMAGES: ReferenceImage[] = [
  {
    id: 'whistler-sat-labels',
    title: 'Whistler Blackcomb — Satellite + Labels',
    resortName: 'Whistler Blackcomb',
    season: '2023/2024',
    category: 'Satellite Hybrid',
    path: './Data_and_images/2024/Whistler_All_Days_Satellite_Labels.png'
  },
  {
    id: 'whistler-terrain',
    title: 'Whistler Blackcomb — Topo Terrain & Pistes',
    resortName: 'Whistler Blackcomb',
    season: '2023/2024',
    category: 'Terrain Map',
    path: './Data_and_images/2024/Whistler_All_Days_Map_Terrain.png'
  },
  {
    id: 'whistler-sat',
    title: 'Whistler Blackcomb — Pure Satellite',
    resortName: 'Whistler Blackcomb',
    season: '2023/2024',
    category: 'Satellite',
    path: './Data_and_images/2024/Whistler_All_Days_Satellite.png'
  },
  {
    id: 'whistler-map',
    title: 'Whistler Blackcomb — Vector Piste Map',
    resortName: 'Whistler Blackcomb',
    season: '2023/2024',
    category: 'Standard Map',
    path: './Data_and_images/2024/Whistler_All_Days_Map.png'
  },
  {
    id: 'hunter-terrain',
    title: 'Hunter Mountain — Terrain & Trails',
    resortName: 'Hunter Mountain',
    season: '2023/2024',
    category: 'Terrain Map',
    path: './Data_and_images/2024/Hunter_All_Days_Map_Terrain.png'
  },
  {
    id: 'hunter-sat-labels',
    title: 'Hunter Mountain — Satellite + Labels',
    resortName: 'Hunter Mountain',
    season: '2023/2024',
    category: 'Satellite Hybrid',
    path: './Data_and_images/2024/Hunter_All_Days_Satellite_Labels.png'
  },
  {
    id: 'hunter-sat',
    title: 'Hunter Mountain — Pure Satellite',
    resortName: 'Hunter Mountain',
    season: '2023/2024',
    category: 'Satellite',
    path: './Data_and_images/2024/Hunter_All_Days_Satellite.png'
  },
  {
    id: 'hunter-map',
    title: 'Hunter Mountain — Standard Map',
    resortName: 'Hunter Mountain',
    season: '2023/2024',
    category: 'Standard Map',
    path: './Data_and_images/2024/Hunter_All_Days_Map.png'
  },
  {
    id: 'park-city-map',
    title: 'Park City Mountain — Full Resort Satellite + Pistes',
    resortName: 'Park City Mountain',
    season: '2021/2022',
    category: 'Satellite Hybrid',
    path: './Data_and_images/2022-Park-City-Map.png'
  },
  {
    id: 'park-city-zoom',
    title: 'Park City Mountain — Canyons & Peaks Detail',
    resortName: 'Park City Mountain',
    season: '2021/2022',
    category: 'Satellite',
    path: './Data_and_images/2022-Park-City.png'
  },
  {
    id: 'snowbasin-2022',
    title: 'Snowbasin Resort — Speed Heatmap Tracks',
    resortName: 'Snowbasin Resort',
    season: '2021/2022',
    category: 'Satellite',
    path: './Data_and_images/2022-Snowbasin.png'
  },
  {
    id: 'smugglers-notch-2022',
    title: "Smugglers' Notch — 3-Peak GPS Paths",
    resortName: "Smugglers' Notch",
    season: '2021/2022',
    category: 'Satellite',
    path: './Data_and_images/2022-Smugglers-Notch.png'
  }
];

export const SESSION_PALETTE = [
  '#38bdf8', // Sky Cyan
  '#f97316', // Bright Orange
  '#a855f7', // Vivid Purple
  '#22c55e', // Alpine Green
  '#f43f5e', // Rose Crimson
  '#eab308', // Gold Amber
  '#14b8a6', // Teal
  '#ec4899', // Magenta Pink
  '#6366f1', // Indigo
  '#84cc16'  // Lime
];

/**
 * Whistler Cool Gradient (matches 2024 Whistler/Hunter reference images):
 * Slow = Deep Royal Blue -> Cyan -> Spring Green -> Yellow -> Orange -> Red
 */
export function getWhistlerSpeedColor(speedKmh: number): string {
  if (speedKmh <= 8) return '#1d4ed8';   // Deep blue
  if (speedKmh <= 18) return '#0284c7';  // Ocean blue
  if (speedKmh <= 28) return '#06b6d4';  // Bright cyan
  if (speedKmh <= 40) return '#10b981';  // Emerald / Spring green
  if (speedKmh <= 52) return '#84cc16';  // Chartreuse lime
  if (speedKmh <= 64) return '#eab308';  // Vivid yellow
  if (speedKmh <= 76) return '#f97316';  // Bright orange
  return '#ef4444';                      // Red hot
}

/**
 * Park City Warm Heatmap (matches 2022 Park City / Snowbasin / Smugglers reference images):
 * Lift / Slow = Deep Violet/Magenta -> Red -> Orange -> Yellow -> Bright Green
 */
export function getParkCitySpeedColor(speedKmh: number): string {
  if (speedKmh <= 10) return '#9333ea';  // Purple / Magenta
  if (speedKmh <= 20) return '#e11d48';  // Crimson Red
  if (speedKmh <= 32) return '#f97316';  // Orange
  if (speedKmh <= 45) return '#facc15';  // Bright Yellow
  if (speedKmh <= 60) return '#84cc16';  // Lime Green
  return '#22c55e';                      // High-speed Neon Green
}

/**
 * Elevation color gradient normalized within a track or resort's min/max elevation
 */
export function getElevationColor(eleM: number, minEleM: number, maxEleM: number): string {
  const span = Math.max(100, maxEleM - minEleM);
  const ratio = Math.max(0, Math.min(1, (eleM - minEleM) / span));
  if (ratio < 0.2) return '#10b981'; // Base valley green
  if (ratio < 0.4) return '#06b6d4'; // Lower mountain cyan
  if (ratio < 0.6) return '#3b82f6'; // Mid-mountain blue
  if (ratio < 0.8) return '#8b5cf6'; // Upper alpine violet
  return '#f43f5e';                  // Summit peak rose/magenta
}

export function getPointColor(
  mode: ColorMode,
  speedKmh: number,
  eleM: number,
  segType: number,
  minEleM: number,
  maxEleM: number,
  sessionIndex: number
): string {
  if (mode === 'activity') {
    return segType === 2 ? '#94a3b8' : '#38bdf8';
  }
  if (mode === 'session') {
    return SESSION_PALETTE[sessionIndex % SESSION_PALETTE.length];
  }
  if (mode === 'elevation') {
    return getElevationColor(eleM, minEleM, maxEleM);
  }
  if (mode === 'speed-parkcity') {
    return getParkCitySpeedColor(speedKmh);
  }
  return getWhistlerSpeedColor(speedKmh);
}

export function buildResortClusters(tracks: SkiTrackDataset[]): ResortCluster[] {
  const map = new Map<string, SkiTrackDataset[]>();
  for (const t of tracks) {
    const list = map.get(t.resortId) || [];
    list.push(t);
    map.set(t.resortId, list);
  }

  const clusters: ResortCluster[] = [];
  for (const [resortId, list] of map.entries()) {
    const first = list[0];
    let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
    let totalDistanceKm = 0;
    let skiDistanceKm = 0;
    let topSpeedKmh = 0;
    let maxAltitudeM = 0;
    let minAltitudeM = 99999;
    let totalVerticalDropM = 0;
    let totalRuns = 0;
    const seasonSet = new Set<string>();

    for (const t of list) {
      if (t.bounds[0][0] < minLat) minLat = t.bounds[0][0];
      if (t.bounds[0][1] < minLon) minLon = t.bounds[0][1];
      if (t.bounds[1][0] > maxLat) maxLat = t.bounds[1][0];
      if (t.bounds[1][1] > maxLon) maxLon = t.bounds[1][1];

      totalDistanceKm += t.totalDistanceKm;
      skiDistanceKm += t.skiDistanceKm;
      if (t.topSpeedKmh > topSpeedKmh) topSpeedKmh = t.topSpeedKmh;
      if (t.maxAltitudeM > maxAltitudeM) maxAltitudeM = t.maxAltitudeM;
      if (t.minAltitudeM > 0 && t.minAltitudeM < minAltitudeM) minAltitudeM = t.minAltitudeM;
      totalVerticalDropM += t.verticalDropM;
      totalRuns += t.runCount;
      seasonSet.add(t.season);
    }

    if (minAltitudeM > maxAltitudeM) minAltitudeM = 0;

    clusters.push({
      resortId,
      resortName: first.resortName,
      resortState: first.resortState,
      resortCountry: first.resortCountry,
      resortRegion: first.resortRegion,
      center: [(minLat + maxLat) / 2, (minLon + maxLon) / 2],
      bounds: [[minLat, minLon], [maxLat, maxLon]],
      tracks: list.sort((a, b) => b.startTimeMs - a.startTimeMs),
      totalDays: list.length,
      totalDistanceKm,
      skiDistanceKm,
      topSpeedKmh,
      maxAltitudeM,
      minAltitudeM,
      totalVerticalDropM,
      totalRuns,
      seasons: Array.from(seasonSet).sort().reverse()
    });
  }

  return clusters.sort((a, b) => b.totalDays - a.totalDays || b.totalDistanceKm - a.totalDistanceKm);
}

// Unit conversion & formatting utilities
export function formatDistance(km: number, units: UnitSystem, decimals = 1): string {
  if (units === 'imperial') {
    const mi = km * 0.621371;
    return `${mi.toFixed(decimals)} mi`;
  }
  return `${km.toFixed(decimals)} km`;
}

export function formatSpeed(kmh: number, units: UnitSystem, decimals = 1): string {
  if (units === 'imperial') {
    const mph = kmh * 0.621371;
    return `${mph.toFixed(decimals)} mph`;
  }
  return `${kmh.toFixed(decimals)} km/h`;
}

export function formatAltitude(meters: number, units: UnitSystem): string {
  if (units === 'imperial') {
    const ft = Math.round(meters * 3.28084);
    return `${ft.toLocaleString()} ft`;
  }
  return `${Math.round(meters).toLocaleString()} m`;
}

export function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}
