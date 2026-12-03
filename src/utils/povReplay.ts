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
  lookDistM: number;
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
    toAltM: 0,
    lookDistM: 0
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Compute terrain-adaptive, zero-clipping 3D camera pose (from -> to) for POV or Chase mode.
 * `queryGroundElevation` must return absolute terrain elevation in meters (already scaled by
 * `terrainExaggeration`) with a GPX elevation fallback.
 */
export function computePovCameraPose(
  frame: InterpolatedTrackFrame,
  mode: Exclude<PovCameraMode, 'free'>,
  queryGroundElevation: (lngLat: [number, number], fallbackEleM: number) => number,
  prev: PovCameraSmoothState,
  dtSec: number,
  terrainExaggeration = 1.35
): PovCameraPose {
  const safeDt = Math.max(0.004, Math.min(0.25, dtSec));
  const reset = !prev.initialized || prev.mode !== mode || frame.isGap;

  // 1. Smooth the heading first so turns carve fluidly without GPS jitter
  const bearingTau = mode === 'pov' ? 0.35 : 0.45;
  const bearingAlpha = reset ? 1 : 1 - Math.exp(-safeDt / bearingTau);
  const smoothBearing = reset
    ? frame.bearingDeg
    : lerpAngleDeg(prev.bearingDeg, frame.bearingDeg, bearingAlpha);

  // 2. Smooth horizontal eye position behind the rider
  const backDistM = mode === 'pov' ? 4 : 95;
  const [rawFromLat, rawFromLon] = destinationPoint(
    frame.lat,
    frame.lon,
    normalizeBearingDeg(smoothBearing + 180),
    backDistM
  );
  const posAlpha = reset ? 1 : 1 - Math.exp(-safeDt / 0.14);
  const fromLat = reset ? rawFromLat : prev.fromLat + (rawFromLat - prev.fromLat) * posAlpha;
  const fromLon = reset ? rawFromLon : prev.fromLon + (rawFromLon - prev.fromLon) * posAlpha;

  // 3. Multi-sample local terrain clearance envelope around the eye & rider
  const eyeGroundEle = queryGroundElevation([fromLon, fromLat], frame.eleM);
  const skierGroundEle = queryGroundElevation([frame.lon, frame.lat], frame.eleM);
  const ringRadiusM = mode === 'pov' ? 14 : 24;
  let localMaxGround = Math.max(eyeGroundEle, skierGroundEle);
  for (const offsetDeg of [0, 90, 180, 270]) {
    const [rLat, rLon] = destinationPoint(
      fromLat,
      fromLon,
      normalizeBearingDeg(smoothBearing + offsetDeg),
      ringRadiusM
    );
    const rEle = queryGroundElevation([rLon, rLat], frame.eleM);
    if (rEle > localMaxGround) localMaxGround = rEle;
  }

  const baseEyeClearanceM =
    mode === 'pov' ? 7 + 3 * terrainExaggeration : 32 + 12 * terrainExaggeration;
  let hardFloorEyeAltM = localMaxGround + baseEyeClearanceM;

  // 4. Terrain-adaptive realistic gaze pitch
  const expectedEleAt = (distM: number): number => frame.eleM + (frame.gradePct / 100) * distM;
  const [probeLat, probeLon] = destinationPoint(fromLat, fromLon, smoothBearing, 120);
  const probe120Ele = queryGroundElevation([probeLon, probeLat], expectedEleAt(120));
  const localSlopeDeg = clamp(
    Math.atan2(probe120Ele - eyeGroundEle, 120) * RAD_TO_DEG,
    -40,
    35
  );
  const desiredPitchDeg =
    mode === 'pov'
      ? clamp(79 + localSlopeDeg * 0.45, 67, 83.5)
      : clamp(70 + localSlopeDeg * 0.35, 58, 78);

  // 5. Ray-march ground intersection along gaze ray for look-at target
  const candidates =
    mode === 'pov' ? [150, 190, 235, 285, 345, 420] : [180, 230, 285, 350, 440];
  const dMin = candidates[0];
  const dMax = candidates[candidates.length - 1];
  const tanDown = Math.tan((90 - desiredPitchDeg) * DEG_TO_RAD);

  let rawLookDistM = dMax;
  let prevDist = dMin;
  let prevDiff = 0;

  for (let i = 0; i < candidates.length; i++) {
    const d = candidates[i];
    const [cLat, cLon] = destinationPoint(fromLat, fromLon, smoothBearing, d);
    const groundEle = queryGroundElevation([cLon, cLat], expectedEleAt(d));
    const rayAlt = hardFloorEyeAltM - d * tanDown;
    const diff = rayAlt - groundEle;

    if (diff <= 0) {
      if (i === 0) {
        rawLookDistM = dMin;
      } else {
        const t = prevDiff > 0 ? prevDiff / (prevDiff - diff) : 0;
        rawLookDistM = prevDist + (d - prevDist) * clamp(t, 0, 1);
      }
      break;
    }

    prevDist = d;
    prevDiff = diff;
  }

  const distAlpha = reset ? 1 : 1 - Math.exp(-safeDt / 0.28);
  const prevLookDist = prev.lookDistM > 0 ? prev.lookDistM : rawLookDistM;
  const lookDistM = reset
    ? rawLookDistM
    : prevLookDist + (rawLookDistM - prevLookDist) * distAlpha;

  const [toLat, toLon] = destinationPoint(fromLat, fromLon, smoothBearing, lookDistM);
  // Keep toAltM exact (unsmoothed) so it matches the true terrain ground height at MapLibre's center
  const toAltM = queryGroundElevation([toLon, toLat], expectedEleAt(lookDistM));

  // 6. Sightline ridge-clearance + max-pitch floor
  const sightlineFractions = [0.12, 0.25, 0.42, 0.62];
  for (const t of sightlineFractions) {
    const sampleDist = lookDistM * t;
    const [sLat, sLon] = destinationPoint(fromLat, fromLon, smoothBearing, sampleDist);
    const sampleGround = queryGroundElevation([sLon, sLat], expectedEleAt(sampleDist));
    const margin = (mode === 'pov' ? 6 : 12) * (1 - t) + 2;
    const requiredEyeAlt = (sampleGround + margin - toAltM * t) / (1 - t);
    if (requiredEyeAlt > hardFloorEyeAltM) {
      hardFloorEyeAltM = requiredEyeAlt;
    }
  }

  const maxAllowedPitch = mode === 'pov' ? 83.5 : 78;
  const minEyeAltForPitch =
    toAltM + lookDistM * Math.tan((90 - maxAllowedPitch) * DEG_TO_RAD);
  if (minEyeAltForPitch > hardFloorEyeAltM) {
    hardFloorEyeAltM = minEyeAltForPitch;
  }

  // 7. Asymmetric smooth eye altitude with hard clearance floor (instant lift, smooth descent)
  const altAlpha = reset ? 1 : 1 - Math.exp(-safeDt / 0.22);
  const smoothedFromAltM = reset
    ? hardFloorEyeAltM
    : prev.fromAltM + (hardFloorEyeAltM - prev.fromAltM) * altAlpha;
  const fromAltM = Math.max(smoothedFromAltM, hardFloorEyeAltM);

  const nextState: PovCameraSmoothState = {
    initialized: true,
    mode,
    bearingDeg: smoothBearing,
    fromLat,
    fromLon,
    fromAltM,
    toLat,
    toLon,
    toAltM,
    lookDistM
  };

  return {
    fromLngLat: [fromLon, fromLat],
    fromAltM,
    toLngLat: [toLon, toLat],
    toAltM,
    bearingDeg: smoothBearing,
    minPitch: mode === 'pov' ? 50 : 45,
    maxPitch: mode === 'pov' ? 84.5 : 80,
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
