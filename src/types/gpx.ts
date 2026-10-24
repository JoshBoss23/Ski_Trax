export type UnitSystem = 'imperial' | 'metric';

export type ColorMode =
  | 'speed-whistler'
  | 'speed-parkcity'
  | 'elevation'
  | 'activity'
  | 'session';

export type MapLayerId =
  | 'satellite-hybrid'
  | 'topo-terrain'
  | 'light-piste'
  | 'dark-alpine';

/**
 * Compact point tuple:
 * [0] lat (deg)
 * [1] lon (deg)
 * [2] elevation (meters)
 * [3] speed (km/h)
 * [4] segmentType (1 = Downhill Ski Run, 2 = Chairlift / Uphill, 0 = Transition)
 * [5] timeOffsetSec (seconds since track start)
 */
export type CompactPoint = [number, number, number, number, number, number];

export interface SkiTrackUnfilteredData {
  center: [number, number];
  bounds: [[number, number], [number, number]];
  durationSec: number;
  movingTimeSec: number;
  totalDistanceKm: number;
  skiDistanceKm: number;
  topSpeedKmh: number;
  rawTopSpeedKmh: number;
  avgSpeedKmh: number;
  maxAltitudeM: number;
  minAltitudeM: number;
  verticalDropM: number;
  totalAscentM: number;
  runCount: number;
  rawPointCount: number;
  topSpeedPoint: [number, number, number];
  points: CompactPoint[];
}

export interface SkiTrackDataset {
  id: string;
  fileName: string;
  relPath: string;
  name: string;
  resortId: string;
  resortName: string;
  resortState: string;
  resortCountry: string;
  resortRegion: string;
  season: string;
  date: string;
  startTimeMs: number;
  durationSec: number;
  movingTimeSec: number;
  isDuplicate: boolean;
  duplicateReason: string;
  center: [number, number];
  bounds: [[number, number], [number, number]];
  totalDistanceKm: number;
  skiDistanceKm: number;
  topSpeedKmh: number;
  rawTopSpeedKmh: number;
  avgSpeedKmh: number;
  maxAltitudeM: number;
  minAltitudeM: number;
  verticalDropM: number;
  totalAscentM: number;
  runCount: number;
  rawPointCount: number;
  topSpeedPoint: [number, number, number];
  points: CompactPoint[];
  filteredPointsRemoved?: number;
  unfiltered?: SkiTrackUnfilteredData;
}

export function getEffectiveTrack(track: SkiTrackDataset, useUnfiltered: boolean): SkiTrackDataset {
  if (!useUnfiltered || !track.unfiltered) {
    return track;
  }
  return {
    ...track,
    ...track.unfiltered,
  };
}

export interface ResortCluster {
  resortId: string;
  resortName: string;
  resortState: string;
  resortCountry: string;
  resortRegion: string;
  center: [number, number];
  bounds: [[number, number], [number, number]];
  tracks: SkiTrackDataset[];
  totalDays: number;
  totalDistanceKm: number;
  skiDistanceKm: number;
  topSpeedKmh: number;
  maxAltitudeM: number;
  minAltitudeM: number;
  totalVerticalDropM: number;
  totalRuns: number;
  seasons: string[];
}

export interface FilterState {
  search: string;
  season: string;
  region: string;
  resortId: string;
  minTopSpeedKmh: number;
  minDistanceKm: number;
  deduplicate: boolean;
  hideChairlifts: boolean;
}

export interface ReferenceImage {
  id: string;
  title: string;
  resortName: string;
  season: string;
  category: string;
  path: string;
}

declare global {
  interface Window {
    PRELOADED_SKI_TRACKS?: SkiTrackDataset[];
  }
}
