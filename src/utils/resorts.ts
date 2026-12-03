import resortsData from '../data/resorts.json';
import {
  ColorMode,
  ReferenceImage,
  ResortCluster,
  SkiTrackDataset,
  SortByOption,
  UnitSystem
} from '../types/gpx';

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

export const KNOWN_RESORTS: ResortDefinition[] = resortsData.resorts;
export const REFERENCE_IMAGES: ReferenceImage[] = resortsData.referenceImages;

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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
  if (speedKmh <= 8) return '#1d4ed8';
  if (speedKmh <= 18) return '#0284c7';
  if (speedKmh <= 28) return '#06b6d4';
  if (speedKmh <= 40) return '#10b981';
  if (speedKmh <= 52) return '#84cc16';
  if (speedKmh <= 64) return '#eab308';
  if (speedKmh <= 76) return '#f97316';
  return '#ef4444';
}

/**
 * Park City Warm Heatmap (matches 2022 Park City / Snowbasin / Smugglers reference images):
 * Lift / Slow = Deep Violet/Magenta -> Red -> Orange -> Yellow -> Bright Green
 */
export function getParkCitySpeedColor(speedKmh: number): string {
  if (speedKmh <= 10) return '#9333ea';
  if (speedKmh <= 20) return '#e11d48';
  if (speedKmh <= 32) return '#f97316';
  if (speedKmh <= 45) return '#facc15';
  if (speedKmh <= 60) return '#84cc16';
  return '#22c55e';
}

/**
 * Elevation color gradient normalized within a track or resort's min/max elevation
 */
export function getElevationColor(eleM: number, minEleM: number, maxEleM: number): string {
  const span = Math.max(100, maxEleM - minEleM);
  const ratio = Math.max(0, Math.min(1, (eleM - minEleM) / span));
  if (ratio < 0.2) return '#10b981';
  if (ratio < 0.4) return '#06b6d4';
  if (ratio < 0.6) return '#3b82f6';
  if (ratio < 0.8) return '#8b5cf6';
  return '#f43f5e';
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

export function buildResortClusters(
  tracks: SkiTrackDataset[],
  sortBy: SortByOption = 'days'
): ResortCluster[] {
  const map = new Map<string, SkiTrackDataset[]>();
  for (const t of tracks) {
    const list = map.get(t.resortId) || [];
    list.push(t);
    map.set(t.resortId, list);
  }

  const clusters: ResortCluster[] = [];
  for (const [resortId, list] of map.entries()) {
    const first = list[0];
    let minLat = 90;
    let maxLat = -90;
    let minLon = 180;
    let maxLon = -180;
    let totalDistanceKm = 0;
    let skiDistanceKm = 0;
    let topSpeedKmh = 0;
    let maxAltitudeM = 0;
    let minAltitudeM = 99999;
    let totalVerticalDropM = 0;
    let totalRuns = 0;
    const seasonSet = new Set<string>();
    const uniqueDates = new Set<string>();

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
      uniqueDates.add(t.date);
    }

    if (minAltitudeM > maxAltitudeM) minAltitudeM = 0;

    // Sort tracks chronologically so Day 1 is the earliest recorded session at that resort
    const sortedTracks = [...list].sort((a, b) => a.startTimeMs - b.startTimeMs);

    clusters.push({
      resortId,
      resortName: first.resortName,
      resortState: first.resortState,
      resortCountry: first.resortCountry,
      resortRegion: first.resortRegion,
      center: [(minLat + maxLat) / 2, (minLon + maxLon) / 2],
      bounds: [
        [minLat, minLon],
        [maxLat, maxLon]
      ],
      tracks: sortedTracks,
      totalDays: uniqueDates.size,
      totalSessions: list.length,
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

  return clusters.sort((a, b) => {
    switch (sortBy) {
      case 'vertical':
        return b.totalVerticalDropM - a.totalVerticalDropM || b.totalDays - a.totalDays;
      case 'distance':
        return b.totalDistanceKm - a.totalDistanceKm || b.totalDays - a.totalDays;
      case 'topSpeed':
        return b.topSpeedKmh - a.topSpeedKmh || b.totalDays - a.totalDays;
      case 'runs':
        return b.totalRuns - a.totalRuns || b.totalDays - a.totalDays;
      case 'date': {
        const latestA = a.tracks[a.tracks.length - 1]?.startTimeMs || 0;
        const latestB = b.tracks[b.tracks.length - 1]?.startTimeMs || 0;
        return latestB - latestA;
      }
      case 'days':
      default:
        return b.totalDays - a.totalDays || b.totalVerticalDropM - a.totalVerticalDropM;
    }
  });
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

export function gradePctToDegrees(gradePct: number): number {
  return Math.round((Math.atan(Math.max(0, gradePct) / 100) * 180) / Math.PI);
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return `${secs}s`;
}
