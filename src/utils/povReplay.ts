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
  /** Instantaneous smooth spline travel heading in degrees [0, 360) */
  tangentBearingDeg: number;
  /** Signed instantaneous turn rate in rad/s (+ = turning right/CW, - = turning left/CCW) */
  turnRateRadPerSec: number;
  /** Signed slope grade in percent (negative = downhill, positive = uphill) */
  gradePct: number;
  /** Signed slope angle in degrees (negative = downhill, positive = uphill) */
  slopeDeg: number;
  pointIndex: number;
  isGap: boolean;
  /** True when currently riding an aerial lift/gondola (not a surface carpet/rope or brief lodge speck) */
  isAerialLiftRide: boolean;
  /** Smooth boarding/unloading clearance ramp [0..1] along aerial lift spans */
  liftClearanceFactor: number;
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
 * Bounded spatial pre-smoothing for undersampled GPX tracks during 3D POV/Chase playback.
 * Smooths downhill jitter across 3 Gaussian passes while clamping every point within
 * `maxDeviationM` (default 3.0 m) of its original raw GPS coordinate.
 */
export function smoothTrackPointsForPlayback(
  points: CompactPoint[],
  maxDeviationM = 3.0
): CompactPoint[] {
  if (!points || points.length < 3) return points ? [...points] : [];

  const result: CompactPoint[] = points.map((p) => [p[0], p[1], p[2], p[3], p[4], p[5]]);
  let segStart = 0;

  const smoothSegment = (start: number, end: number) => {
    const len = end - start + 1;
    if (len < 3 || points[start][4] === 2 || points[start][4] === -1) return;

    for (let pass = 0; pass < 3; pass++) {
      const prevPass: CompactPoint[] = result
        .slice(start, end + 1)
        .map((p) => [p[0], p[1], p[2], p[3], p[4], p[5]]);

      for (let k = 1; k < len - 1; k++) {
        const a = prevPass[k - 1];
        const b = prevPass[k];
        const c = prevPass[k + 1];
        const raw = points[start + k];

        let smLat = a[0] * 0.22 + b[0] * 0.56 + c[0] * 0.22;
        let smLon = a[1] * 0.22 + b[1] * 0.56 + c[1] * 0.22;
        const smEle = a[2] * 0.22 + b[2] * 0.56 + c[2] * 0.22;

        const devM = haversineMeters(raw[0], raw[1], smLat, smLon);
        if (devM > maxDeviationM && devM > 1e-6) {
          const ratio = maxDeviationM / devM;
          smLat = raw[0] + (smLat - raw[0]) * ratio;
          smLon = raw[1] + (smLon - raw[1]) * ratio;
        }

        // Preserve raw speed verbatim so adjacent skiing points never bleed into stationary pauses
        result[start + k] = [smLat, smLon, smEle, raw[3], raw[4], raw[5]];
      }
    }
  };

  for (let i = 1; i < points.length; i++) {
    if (
      isSegmentGap(points[i - 1], points[i]) ||
      points[i][4] !== points[i - 1][4] ||
      points[i][5] - points[i - 1][5] > 12
    ) {
      smoothSegment(segStart, i - 1);
      segStart = i;
    }
  }
  smoothSegment(segStart, points.length - 1);

  return result;
}

function evalCatmullRomSegment(
  p0: CompactPoint,
  p1: CompactPoint,
  p2: CompactPoint,
  p3: CompactPoint,
  u: number
): [number, number, number] {
  const cosLat = Math.max(0.15, Math.cos(p1[0] * DEG_TO_RAD));
  const mPerLon = 111320 * cosLat;
  const mPerLat = 110540;

  const toXY = (p: CompactPoint): [number, number, number] => [
    (p[1] - p1[1]) * mPerLon,
    (p[0] - p1[0]) * mPerLat,
    p[2]
  ];

  const v1 = toXY(p1);
  const v2 = toXY(p2);
  // Use reflected phantom points at segment boundaries to keep C1 tangents smooth
  const rawV0 = toXY(p0);
  const v0: [number, number, number] =
    p0 === p1 ? [v1[0] - (v2[0] - v1[0]), v1[1] - (v2[1] - v1[1]), v1[2] - (v2[2] - v1[2])] : rawV0;
  const rawV3 = toXY(p3);
  const v3: [number, number, number] =
    p3 === p2 ? [v2[0] + (v2[0] - v1[0]), v2[1] + (v2[1] - v1[1]), v2[2] + (v2[2] - v1[2])] : rawV3;

  const d01 = Math.hypot(v1[0] - v0[0], v1[1] - v0[1]);
  const d12 = Math.hypot(v2[0] - v1[0], v2[1] - v1[1]);
  const d23 = Math.hypot(v3[0] - v2[0], v3[1] - v2[1]);

  if (d12 < 1e-4) {
    return [
      p1[0] + (p2[0] - p1[0]) * u,
      p1[1] + (p2[1] - p1[1]) * u,
      p1[2] + (p2[2] - p1[2]) * u
    ];
  }

  // Centripetal knot parameterization (alpha = 0.5 -> sqrt(distance))
  const t0 = 0;
  const t1 = t0 + Math.sqrt(Math.max(1e-3, d01));
  const t2 = t1 + Math.sqrt(Math.max(1e-3, d12));
  const t3 = t2 + Math.sqrt(Math.max(1e-3, d23));
  const t = t1 + u * (t2 - t1);

  const mix3 = (
    a: [number, number, number],
    b: [number, number, number],
    ta: number,
    tb: number
  ): [number, number, number] => {
    const dt = tb - ta;
    if (dt < 1e-6) return a;
    const w = (t - ta) / dt;
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
  };

  const a1 = mix3(v0, v1, t0, t1);
  const a2 = mix3(v1, v2, t1, t2);
  const a3 = mix3(v2, v3, t2, t3);
  const b1 = mix3(a1, a2, t0, t2);
  const b2 = mix3(a2, a3, t1, t3);
  const c = mix3(b1, b2, t1, t2);

  return [p1[0] + c[1] / mPerLat, p1[1] + c[0] / mPerLon, c[2]];
}

function evalSplineAtTime(
  points: CompactPoint[],
  targetSec: number
): {
  lat: number;
  lon: number;
  eleM: number;
  speedKmh: number;
  segType: number;
  idx: number;
  nextIdx: number;
  gap: boolean;
  clampedT: number;
} {
  const firstT = points[0][5];
  const lastT = points[points.length - 1][5];
  const clampedT = Math.max(firstT, Math.min(lastT, targetSec));
  const idx = findBracketIndex(points, clampedT);
  const nextIdx = Math.min(points.length - 1, idx + 1);
  const p1 = points[idx];
  const p2 = points[nextIdx];

  const gap = idx !== nextIdx && isSegmentGap(p1, p2);
  const span = p2[5] - p1[5];
  const frac = !gap && span > 1e-6 ? Math.max(0, Math.min(1, (clampedT - p1[5]) / span)) : 0;

  let lat = p1[0];
  let lon = p1[1];
  let eleM = p1[2];

  if (!gap && idx !== nextIdx) {
    const canPrev =
      idx > 0 &&
      !isSegmentGap(points[idx - 1], p1) &&
      points[idx - 1][4] === p1[4] &&
      p1[5] - points[idx - 1][5] <= 8;
    const canNext =
      nextIdx + 1 < points.length &&
      !isSegmentGap(p2, points[nextIdx + 1]) &&
      points[nextIdx + 1][4] === p2[4] &&
      points[nextIdx + 1][5] - p2[5] <= 8;

    const p0 = canPrev ? points[idx - 1] : p1;
    const p3 = canNext ? points[nextIdx + 1] : p2;
    [lat, lon, eleM] = evalCatmullRomSegment(p0, p1, p2, p3, frac);
  }

  let speedKmh = gap ? 0 : p1[3] + (p2[3] - p1[3]) * frac;
  if (!gap && idx !== nextIdx && span >= 8) {
    const segDistM = haversineMeters(p1[0], p1[1], p2[0], p2[1]);
    const intervalSpeedKmh = (segDistM / span) * 3.6;
    if (intervalSpeedKmh < 3.5) {
      const pauseSpeedKmh = intervalSpeedKmh < 1.2 ? 0 : intervalSpeedKmh;
      const rampSec = Math.min(3.0, span * 0.25);
      const tFromStart = clampedT - p1[5];
      const tToEnd = p2[5] - clampedT;
      if (rampSec > 1e-6 && tFromStart < rampSec) {
        speedKmh = p1[3] + (pauseSpeedKmh - p1[3]) * (tFromStart / rampSec);
      } else if (rampSec > 1e-6 && tToEnd < rampSec) {
        speedKmh = p2[3] + (pauseSpeedKmh - p2[3]) * (tToEnd / rampSec);
      } else {
        speedKmh = pauseSpeedKmh;
      }
    }
  }
  const segType = frac < 0.5 ? p1[4] : p2[4];
  return { lat, lon, eleM, speedKmh, segType, idx, nextIdx, gap, clampedT };
}

/**
 * Continuously interpolate track telemetry at `timeSec` via a Centripetal Catmull-Rom spline
 * and compute a look-ahead target `lookAheadMeters` down the track for smooth 3D POV/Chase tracking.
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
      tangentBearingDeg: 0,
      turnRateRadPerSec: 0,
      gradePct: 0,
      slopeDeg: 0,
      pointIndex: 0,
      isGap: false,
      isAerialLiftRide: false,
      liftClearanceFactor: 0,
      lookAheadLat: laLat,
      lookAheadLon: laLon,
      lookAheadEleM: p[2],
      compactPoint: p
    };
  }

  const curState = evalSplineAtTime(points, timeSec);
  const { lat, lon, eleM, speedKmh, segType, idx, nextIdx, gap, clampedT } = curState;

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

  // Compute continuous instantaneous spline tangent, signed turn rate & aerial lift ramp
  let tangentBearingDeg = bearingDeg;
  let turnRateRadPerSec = 0;
  let isAerialLiftRide = false;
  let liftClearanceFactor = 0;

  if (!gap) {
    // Find current contiguous non-gap time window boundaries
    let segMinIdx = idx;
    while (
      segMinIdx > 0 &&
      !isSegmentGap(points[segMinIdx - 1], points[segMinIdx]) &&
      points[segMinIdx - 1][4] === segType
    ) {
      segMinIdx--;
    }
    let segMaxIdx = nextIdx;
    while (
      segMaxIdx + 1 < points.length &&
      !isSegmentGap(points[segMaxIdx], points[segMaxIdx + 1]) &&
      points[segMaxIdx + 1][4] === segType
    ) {
      segMaxIdx++;
    }

    if (segType === 2) {
      const liftSpanDistM = haversineMeters(
        points[segMinIdx][0],
        points[segMinIdx][1],
        points[segMaxIdx][0],
        points[segMaxIdx][1]
      );
      const liftEleDeltaM = Math.abs(points[segMaxIdx][2] - points[segMinIdx][2]);
      isAerialLiftRide =
        liftSpanDistM >= 80 && (liftEleDeltaM >= 18 || liftSpanDistM >= 250);
      if (isAerialLiftRide) {
        const dStart = haversineMeters(points[segMinIdx][0], points[segMinIdx][1], lat, lon);
        const dEnd = haversineMeters(lat, lon, points[segMaxIdx][0], points[segMaxIdx][1]);
        const u = Math.max(0, Math.min(1, Math.min(dStart, dEnd) / 26));
        liftClearanceFactor = u * u * (3 - 2 * u);
      }
    }

    if (speedKmh >= 2.0) {
      const segMinT = points[segMinIdx][5];
      const segMaxT = points[segMaxIdx][5];

      const tTanMinus = Math.max(segMinT, clampedT - 0.35);
      const tTanPlus = Math.min(segMaxT, clampedT + 0.35);
      if (tTanPlus - tTanMinus > 0.05) {
        const sA = evalSplineAtTime(points, tTanMinus);
        const sB = evalSplineAtTime(points, tTanPlus);
        if (haversineMeters(sA.lat, sA.lon, sB.lat, sB.lon) >= 0.4) {
          tangentBearingDeg = computeBearingDeg(sA.lat, sA.lon, sB.lat, sB.lon);
        }
      }

      if (segType !== 2 && speedKmh >= 3.0) {
        const win = 0.75;
        const tBefore = clampedT - win;
        const tAfter = clampedT + win;
        if (tBefore >= segMinT && tAfter <= segMaxT) {
          const sBefore = evalSplineAtTime(points, tBefore);
          const sAfter = evalSplineAtTime(points, tAfter);
          const dIn = haversineMeters(sBefore.lat, sBefore.lon, lat, lon);
          const dOut = haversineMeters(lat, lon, sAfter.lat, sAfter.lon);
          if (dIn >= 0.4 && dOut >= 0.4) {
            const bIn = computeBearingDeg(sBefore.lat, sBefore.lon, lat, lon);
            const bOut = computeBearingDeg(lat, lon, sAfter.lat, sAfter.lon);
            let diffDeg = normalizeBearingDeg(bOut) - normalizeBearingDeg(bIn);
            if (diffDeg > 180) diffDeg -= 360;
            if (diffDeg < -180) diffDeg += 360;
            turnRateRadPerSec = Math.max(-1.8, Math.min(1.8, (diffDeg * DEG_TO_RAD) / win));
          }
        }
      }
    }
  }

  const compactPoint: CompactPoint = [lat, lon, eleM, speedKmh, segType, clampedT];

  return {
    lat,
    lon,
    eleM,
    speedKmh,
    segType,
    timeOffsetSec: clampedT,
    bearingDeg,
    tangentBearingDeg,
    turnRateRadPerSec,
    gradePct,
    slopeDeg,
    pointIndex: idx,
    isGap: gap,
    isAerialLiftRide,
    liftClearanceFactor,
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
    (mode === 'pov' ? 7 + 3 * terrainExaggeration : 32 + 12 * terrainExaggeration) +
    (mode === 'pov' && frame.liftClearanceFactor > 0 ? 8.0 * frame.liftClearanceFactor : 0);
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
