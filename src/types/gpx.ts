export type UnitSystem = 'imperial' | 'metric';

export type MapViewMode = '2d' | '3d' | 'alpine';

export type FogLevel = 'off' | 'light' | 'medium' | 'heavy';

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

export type SortByOption =
  | 'days'
  | 'vertical'
  | 'distance'
  | 'topSpeed'
  | 'date'
  | 'runs';

export type SkiRunDifficulty = 'green' | 'blue' | 'black' | 'double-black';

export type DifficultySource = 'official' | 'official-glade' | 'calculated';

export interface ResortPisteWay {
  name: string;
  difficulty: SkiRunDifficulty | null;
  isGlade: boolean;
  isArea: boolean;
  bounds: [[number, number], [number, number]];
  coords: [number, number][];
}

export interface ResortLiftWay {
  name: string;
  type: string;
  coords: [number, number][];
}

export interface ResortBuildingPoly {
  coords: [number, number][];
  heightM: number;
}

export interface ResortInfraData {
  resortId: string;
  lifts: ResortLiftWay[];
  buildings: ResortBuildingPoly[];
}

/**
 * Compact point tuple:
 * [0] lat (deg)
 * [1] lon (deg)
 * [2] elevation (meters)
 * [3] speed (km/h)
 * [4] segmentType (1 = Downhill Ski Run, 2 = Chairlift / Uphill, 0 = Transition, -1 = Track/Pause Break)
 * [5] timeOffsetSec (seconds since track start)
 */
export type CompactPoint = [number, number, number, number, number, number];

export interface SkiRunSegment {
  runNumber: number;
  startIdx: number;
  endIdx: number;
  startTimeOffsetSec: number;
  endTimeOffsetSec: number;
  durationSec: number;
  startClockTime: string;
  distanceKm: number;
  verticalDropM: number;
  startAltitudeM: number;
  endAltitudeM: number;
  topSpeedKmh: number;
  avgSpeedKmh: number;
  avgGradePct: number;
  maxGradePct: number;
  difficulty: SkiRunDifficulty;
  difficultySource: DifficultySource;
  trailNames?: string[];
  offPistePct?: number;
  isGlade?: boolean;
  bounds: [[number, number], [number, number]];
  topSpeedPoint: [number, number, number];
}

export interface SpeedZoneBreakdown {
  slow: number;
  cruise: number;
  fast: number;
  charge: number;
}

export interface SkiTrackUnfilteredSummary {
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
  runs: SkiRunSegment[];
  speedZones: SpeedZoneBreakdown;
}

export interface TrackGeometryPayload {
  id: string;
  points: CompactPoint[];
  unfilteredPoints?: CompactPoint[];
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
  localOffsetMin?: number;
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
  runs: SkiRunSegment[];
  speedZones: SpeedZoneBreakdown;
  filteredPointsRemoved: number;
  glitchPointsRemoved: number;
  vehiclePointsRemoved: number;
  unfiltered?: SkiTrackUnfilteredSummary;
  points?: CompactPoint[];
  unfilteredPoints?: CompactPoint[];
}

export function getEffectiveTrack(
  track: SkiTrackDataset,
  useUnfiltered: boolean,
  geometry?: TrackGeometryPayload | null
): SkiTrackDataset {
  const basePoints = geometry?.points ?? track.points;
  const rawPoints = geometry?.unfilteredPoints ?? track.unfilteredPoints;

  if (!useUnfiltered || !track.unfiltered) {
    return basePoints !== track.points ? { ...track, points: basePoints } : track;
  }

  return {
    ...track,
    ...track.unfiltered,
    points: rawPoints ?? basePoints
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
  totalSessions: number;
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
  useUnfiltered: boolean;
  sortBy: SortByOption;
}

export interface ReferenceImage {
  id: string;
  title: string;
  resortName: string;
  season: string;
  category: string;
  path: string;
}
