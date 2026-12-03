import { CompactPoint, SkiRunSegment } from '../types/gpx';
import { haversineMeters } from './resorts';

export type PovCameraMode = 'free' | 'pov' | 'chase';

export interface InterpolatedTrackFrame {
  lat: number;
  lon: number;
  eleM: number;
  speedKmh: number;
  segType: number;
  timeOffsetSec: number;
  bearingDeg: number;
  /** Signed slope grade in percent (negative = downhill, positive = uphill) */
  gradePct: number;
  /** Signed slope angle in degrees (negative = downhill, positive = uphill) */
  slopeDeg: number;
  pointIndex: number;
  isGap: boolean;
  lookAheadLat: number;
  lookAheadLon: number;
  lookAheadEleM: number;
  /** CompactPoint tuple representation for compatibility with 2D/3D beacon & telemetry */
  compactPoint: CompactPoint;
}

export interface PovCameraSmoothState {
  initialized: boolean;
  mode: PovCameraMode;
  bearingDeg: number;
  fromLat: number;
  fromLon: number;
  fromAltM: number;
  toLat: number;
  toLon: number;
  toAltM: number;
}

export interface PovCameraPose {
  fromLngLat: [number, number];
  fromAltM: number;
  toLngLat: [number, number];
  toAltM: number;
  bearingDeg: number;
  minPitch: number;
  maxPitch: number;
  smoothState: PovCameraSmoothState;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EARTH_RADIUS_M = 6371000;

export function normalizeBearingDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/**
 * Shortest-arc angular interpolation between two bearings in degrees.
 */
export function lerpAngleDeg(currentDeg: number, targetDeg: number, alpha: number): number {
  const a = normalizeBearingDeg(currentDeg);
  const b = normalizeBearingDeg(targetDeg);
  let diff = b - a;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return normalizeBearingDeg(a + diff * Math.max(0, Math.min(1, alpha)));
}

/**
 * Initial great-circle bearing from point 1 to point 2 in degrees [0, 360).
 */
export function computeBearingDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return 0;
  return normalizeBearingDeg(Math.atan2(y, x) * RAD_TO_DEG);
}

/**
 * Compute destination [lat, lon] given a start point, bearing (deg), and distance (meters).
 */
export function destinationPoint(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceMeters: number
): [number, number] {
  if (Math.abs(distanceMeters) < 1e-6) return [lat, lon];
  const angularDist = distanceMeters / EARTH_RADIUS_M;
  const theta = bearingDeg * DEG_TO_RAD;
  const phi1 = lat * DEG_TO_RAD;
  const lambda1 = lon * DEG_TO_RAD;

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const sinAd = Math.sin(angularDist);
  const cosAd = Math.cos(angularDist);

  const sinPhi2 = sinPhi1 * cosAd + cosPhi1 * sinAd * Math.cos(theta);
  const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)));
  const y = Math.sin(theta) * sinAd * cosPhi1;
  const x = cosAd - sinPhi1 * sinPhi2;
  const lambda2 = lambda1 + Math.atan2(y, x);

  return [phi2 * RAD_TO_DEG, ((lambda2 * RAD_TO_DEG + 540) % 360) - 180];
}

export function bearingToCompass(bearingDeg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(normalizeBearingDeg(bearingDeg) / 45) % 8;
  return dirs[idx];
}

function isSegmentGap(p0: CompactPoint, p1: CompactPoint): boolean {
  if (p1[4] === -1 || p0[4] === -1) return true;
  if (Math.abs(p1[0] - p0[0]) > 0.015 || Math.abs(p1[1] - p0[1]) > 0.015) return true;
  if (p1[5] - p0[5] > 120) return true;
  return false;
}

/**
 * Binary search the lower-bound index where points[idx][5] <= targetSec.
 */
export function findBracketIndex(points: CompactPoint[], targetSec: number): number {
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid][5] <= targetSec) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Continuously interpolate track telemetry at `timeSec` and compute a look-ahead
 * target `lookAheadMeters` down the track for smooth 3D POV/Chase camera tracking.
 */
export function interpolateTrackAtTime(
  points: CompactPoint[],
  timeSec: number,
  lookAheadMeters = 110
): InterpolatedTrackFrame | null {
  if (!points || points.length === 0) return null;
  if (points.length === 1) {
    const p = points[0];
    const [laLat, laLon] = destinationPoint(p[0], p[1], 0, lookAheadMeters);
    return {
      lat: p[0],
      lon: p[1],
      eleM: p[2],
      speedKmh: p[3],
      segType: p[4],
      timeOffsetSec: p[5],
      bearingDeg: 0,
      gradePct: 0,
      slopeDeg: 0,
      pointIndex: 0,
      isGap: false,
      lookAheadLat: laLat,
      lookAheadLon: laLon,
      lookAheadEleM: p[2],
      compactPoint: p
    };
  }

  const firstT = points[0][5];
  const lastT = points[points.length - 1][5];
  const clampedT = Math.max(firstT, Math.min(lastT, timeSec));
  const idx = findBracketIndex(points, clampedT);
  const nextIdx = Math.min(points.length - 1, idx + 1);
  const p0 = points[idx];
  const p1 = points[nextIdx];

  const gap = idx !== nextIdx && isSegmentGap(p0, p1);
  const span = p1[5] - p0[5];
  const frac = !gap && span > 1e-6 ? Math.max(0, Math.min(1, (clampedT - p0[5]) / span)) : 0;

  const lat = p0[0] + (p1[0] - p0[0]) * frac;
  const lon = p0[1] + (p1[1] - p0[1]) * frac;
  const eleM = p0[2] + (p1[2] - p0[2]) * frac;
  const speedKmh = p0[3] + (p1[3] - p0[3]) * frac;
  const segType = frac < 0.5 ? p0[4] : p1[4];

  // Walk forward along the track to find a smooth look-ahead point
  let accDist = 0;
  let prevLat = lat;
  let prevLon = lon;
  let prevEle = eleM;
  let lookLat = lat;
  let lookLon = lon;
  let lookEle = eleM;
  let foundLookAhead = false;

  for (let i = nextIdx; i < points.length; i++) {
    const cur = points[i];
    if (i > idx && isSegmentGap(points[i - 1], cur)) {
      break;
    }
    const segDist = haversineMeters(prevLat, prevLon, cur[0], cur[1]);
    if (segDist < 0.2) continue;

    if (accDist + segDist >= lookAheadMeters) {
      const rem = lookAheadMeters - accDist;
      const ratio = rem / segDist;
      lookLat = prevLat + (cur[0] - prevLat) * ratio;
      lookLon = prevLon + (cur[1] - prevLon) * ratio;
      lookEle = prevEle + (cur[2] - prevEle) * ratio;
      accDist = lookAheadMeters;
      foundLookAhead = true;
      break;
    }

    accDist += segDist;
    prevLat = cur[0];
    prevLon = cur[1];
    prevEle = cur[2];
    lookLat = cur[0];
    lookLon = cur[1];
    lookEle = cur[2];
  }

  // Determine travel bearing; if near end of track or stationary, look backward to get valid heading
  let bearingDeg = 0;
  const lookDist = haversineMeters(lat, lon, lookLat, lookLon);
  if (lookDist >= 3) {
    bearingDeg = computeBearingDeg(lat, lon, lookLat, lookLon);
  } else {
    // Walk backward to find last meaningful movement vector
    for (let i = idx; i >= 0; i--) {
      const back = points[i];
      if (i < idx && isSegmentGap(back, points[i + 1])) break;
      const backDist = haversineMeters(back[0], back[1], lat, lon);
      if (backDist >= 5) {
        bearingDeg = computeBearingDeg(back[0], back[1], lat, lon);
        break;
      }
    }
  }

  // If we hit the end of the track (or a gap) before reaching lookAheadMeters,
  // extrapolate the look-ahead target forward along the travel bearing so the camera doesn't nose-dive.
  if (!foundLookAhead) {
    const remaining = Math.max(0, lookAheadMeters - accDist);
    const slopePerM = accDist >= 10 ? (lookEle - eleM) / accDist : -0.15;
    const [extLat, extLon] = destinationPoint(lookLat, lookLon, bearingDeg, remaining);
    lookLat = extLat;
    lookLon = extLon;
    lookEle = lookEle + slopePerM * remaining;
  }

  const horizDist = Math.max(10, haversineMeters(lat, lon, lookLat, lookLon));
  const deltaEle = lookEle - eleM;
  const gradePct = Math.max(-120, Math.min(120, (deltaEle / horizDist) * 100));
  const slopeDeg = Math.atan2(deltaEle, horizDist) * RAD_TO_DEG;

  const compactPoint: CompactPoint = [lat, lon, eleM, speedKmh, segType, clampedT];

  return {
    lat,
    lon,
    eleM,
    speedKmh,
    segType,
    timeOffsetSec: clampedT,
    bearingDeg,
    gradePct,
    slopeDeg,
    pointIndex: idx,
    isGap: gap,
    lookAheadLat: lookLat,
    lookAheadLon: lookLon,
    lookAheadEleM: lookEle,
    compactPoint
  };
}

export function createInitialSmoothState(): PovCameraSmoothState {
  return {
    initialized: false,
    mode: 'free',
    bearingDeg: 0,
    fromLat: 0,
    fromLon: 0,
    fromAltM: 0,
    toLat: 0,
    toLon: 0,
    toAltM: 0
  };
}

/**
 * Compute exponentially-smoothed 3D camera pose (from -> to) for POV or Chase mode.
 * `groundEleAtFrom` and `groundEleAtTo` should be queried from MapLibre's terrain
 * (already scaled by terrainExaggeration) with a GPX elevation fallback.
 */
export function computePovCameraPose(
  frame: InterpolatedTrackFrame,
  mode: Exclude<PovCameraMode, 'free'>,
  queryGroundElevation: (lngLat: [number, number], fallbackEleM: number) => number,
  prev: PovCameraSmoothState,
  dtSec: number
): PovCameraPose {
  const safeDt = Math.max(0.004, Math.min(0.25, dtSec));
  const reset = !prev.initialized || prev.mode !== mode || frame.isGap;

  // Smooth the heading first so turns carve fluidly without GPS jitter
  const bearingTau = mode === 'pov' ? 0.42 : 0.5;
  const bearingAlpha = reset ? 1 : 1 - Math.exp(-safeDt / bearingTau);
  const smoothBearing = reset
    ? frame.bearingDeg
    : lerpAngleDeg(prev.bearingDeg, frame.bearingDeg, bearingAlpha);

  // Desired camera eye ("from") and target ("to") based on mode
  const backDistM = mode === 'pov' ? 14 : 135;
  const aheadDistM = mode === 'pov' ? 165 : 55;
  const eyeClearanceM = mode === 'pov' ? 24 : 68;
  const targetOffsetM = mode === 'pov' ? 2 : 4;

  const [rawFromLat, rawFromLon] = destinationPoint(
    frame.lat,
    frame.lon,
    normalizeBearingDeg(smoothBearing + 180),
    backDistM
  );
  const [rawToLat, rawToLon] = destinationPoint(
    frame.lat,
    frame.lon,
    smoothBearing,
    aheadDistM
  );

  const skierGroundEle = queryGroundElevation([frame.lon, frame.lat], frame.eleM);
  const fromGroundEle = queryGroundElevation([rawFromLon, rawFromLat], frame.eleM);
  const toGroundEle = queryGroundElevation([rawToLon, rawToLat], frame.lookAheadEleM);

  // Ensure the camera never dips below the terrain surface even over convex ridges
  const rawFromAltM =
    mode === 'pov'
      ? Math.max(fromGroundEle, skierGroundEle) + eyeClearanceM
      : Math.max(fromGroundEle + 36, skierGroundEle + eyeClearanceM);
  const rawToAltM = toGroundEle + targetOffsetM;

  // Frame-rate-independent exponential smoothing for position & altitude
  const posAlpha = reset ? 1 : 1 - Math.exp(-safeDt / 0.16);
  const altAlpha = reset ? 1 : 1 - Math.exp(-safeDt / 0.28);

  const fromLat = reset ? rawFromLat : prev.fromLat + (rawFromLat - prev.fromLat) * posAlpha;
  const fromLon = reset ? rawFromLon : prev.fromLon + (rawFromLon - prev.fromLon) * posAlpha;
  const fromAltM = reset ? rawFromAltM : prev.fromAltM + (rawFromAltM - prev.fromAltM) * altAlpha;

  const toLat = reset ? rawToLat : prev.toLat + (rawToLat - prev.toLat) * posAlpha;
  const toLon = reset ? rawToLon : prev.toLon + (rawToLon - prev.toLon) * posAlpha;
  const toAltM = reset ? rawToAltM : prev.toAltM + (rawToAltM - prev.toAltM) * altAlpha;

  const nextState: PovCameraSmoothState = {
    initialized: true,
    mode,
    bearingDeg: smoothBearing,
    fromLat,
    fromLon,
    fromAltM,
    toLat,
    toLon,
    toAltM
  };

  return {
    fromLngLat: [fromLon, fromLat],
    fromAltM,
    toLngLat: [toLon, toLat],
    toAltM,
    bearingDeg: smoothBearing,
    minPitch: mode === 'pov' ? 42 : 48,
    maxPitch: mode === 'pov' ? 82 : 76,
    smoothState: nextState
  };
}

/**
 * Find the SkiRunSegment containing the given elapsed time, if any.
 */
export function findRunAtTime(
  runs: SkiRunSegment[],
  timeSec: number
): SkiRunSegment | null {
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (timeSec >= r.startTimeOffsetSec && timeSec <= r.endTimeOffsetSec) {
      return r;
    }
  }
  return null;
}
