import {
  CompactPoint,
  ResortPisteWay,
  SkiRunSegment,
  SkiTrackDataset,
  SkiTrackUnfilteredSummary,
  SpeedZoneBreakdown,
  TrackGeometryPayload
} from '../types/gpx';
import { filterSkiTrack, RawTrackPoint } from './kinematicsFilter';
import { haversineMeters, KNOWN_RESORTS, ResortDefinition } from './resorts';
import { buildSkiRunSegments, findRawRunIntervals } from './runDetector';

export interface ParsedGpxResult {
  track: SkiTrackDataset;
  geometry: TrackGeometryPayload;
}

export interface ParseGpxOptions {
  id?: string;
  idPrefix?: string;
  relPath?: string;
  isDuplicate?: boolean;
  duplicateReason?: string;
  pistes?: ResortPisteWay[];
}

interface ExtractedGpx {
  gpxName: string;
  points: RawTrackPoint[];
  localOffsetMin: number | null;
}

const ATTR_LAT_RE = /\blat=["']([^"']+)["']/i;
const ATTR_LON_RE = /\blon=["']([^"']+)["']/i;
const ELE_RE = /<ele[^>]*>\s*([^<\s]+)\s*<\/ele>/i;
const TIME_RE = /<time[^>]*>\s*([^<\s]+)\s*<\/time>/i;
const TZ_OFFSET_RE = /(?:Z|([+-])(\d{2}):?(\d{2}))$/i;

export function parseIsoOffsetMinutes(isoStr: string): number | null {
  const m = TZ_OFFSET_RE.exec(isoStr.trim());
  if (!m) return null;
  if (!m[1]) return 0; // 'Z'
  const sign = m[1] === '-' ? -1 : 1;
  const hrs = parseInt(m[2], 10);
  const mins = parseInt(m[3], 10);
  return sign * (hrs * 60 + mins);
}

/**
 * Pure-TS GPX XML extractor (runs identically in Node/Vitest and Browser without DOMParser).
 * Preserves `<trkseg>` boundaries via `segIndex` and captures local timezone offset from timestamps.
 */
export function extractGpxPoints(xmlText: string): ExtractedGpx {
  let gpxName = '';
  const trkNameMatch = /<trk\b[^>]*>[\s\S]*?<name[^>]*>([\s\S]*?)<\/name>/i.exec(xmlText);
  if (trkNameMatch) {
    const candidate = trkNameMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
    if (
      candidate &&
      candidate !== 'gpx.studio' &&
      candidate !== 'Village Lift' &&
      candidate !== 'Unknown Lift'
    ) {
      gpxName = candidate;
    }
  }
  if (!gpxName) {
    const anyNameRe = /<name[^>]*>([\s\S]*?)<\/name>/gi;
    let nm: RegExpExecArray | null;
    while ((nm = anyNameRe.exec(xmlText)) !== null) {
      const candidate = nm[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
      if (
        candidate &&
        candidate !== 'gpx.studio' &&
        candidate !== 'Village Lift' &&
        candidate !== 'Unknown Lift' &&
        candidate !== 'Slopes' &&
        candidate !== 'Core Coders Ltd'
      ) {
        gpxName = candidate;
        break;
      }
    }
  }

  const points: RawTrackPoint[] = [];
  let localOffsetMin: number | null = null;

  // Split around <trkseg> boundaries so segment breaks are preserved
  const segChunks = xmlText.split(/<trkseg\b[^>]*>/i);
  const hasSegTags = segChunks.length > 1;
  const trkptRe = /<trkpt\b([^>]*)(?:\/>|>([\s\S]*?)<\/trkpt>)/gi;

  for (let chunkIdx = hasSegTags ? 1 : 0; chunkIdx < segChunks.length; chunkIdx++) {
    const segBody = hasSegTags ? segChunks[chunkIdx].split(/<\/trkseg>/i)[0] : segChunks[chunkIdx];
    const segIndex = hasSegTags ? chunkIdx - 1 : 0;
    trkptRe.lastIndex = 0;

    let match: RegExpExecArray | null;
    while ((match = trkptRe.exec(segBody)) !== null) {
      const attrs = match[1];
      const inner = match[2] || '';
      const latMatch = ATTR_LAT_RE.exec(attrs);
      const lonMatch = ATTR_LON_RE.exec(attrs);
      if (!latMatch || !lonMatch) continue;

      const lat = parseFloat(latMatch[1]);
      const lon = parseFloat(lonMatch[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;

      let ele = 0;
      const eleMatch = ELE_RE.exec(inner);
      if (eleMatch) {
        const parsedEle = parseFloat(eleMatch[1]);
        if (Number.isFinite(parsedEle)) ele = parsedEle;
      }

      let timeMs = 0;
      const timeMatch = TIME_RE.exec(inner);
      if (timeMatch) {
        const rawTime = timeMatch[1].trim();
        const parsedMs = Date.parse(rawTime);
        if (Number.isFinite(parsedMs)) {
          timeMs = parsedMs;
          if (localOffsetMin === null) {
            localOffsetMin = parseIsoOffsetMinutes(rawTime);
          }
        }
      }

      points.push({ lat, lon, ele, timeMs, segIndex });
    }
  }

  return { gpxName, points, localOffsetMin };
}

interface ComputedMetricsResult {
  summary: SkiTrackUnfilteredSummary;
  points: CompactPoint[];
  startTimeMs: number;
  endTimeMs: number;
}

/**
 * Reclassifies straight, constant-speed downhill aerial cable / gondola spans as lift (`segType = 2`).
 */
function reclassifyDownhillGondolas(
  rawPts: RawTrackPoint[],
  distM: Float64Array,
  smoothSpeedKmh: Float64Array,
  segType: Int8Array
): void {
  const n = rawPts.length;
  let spanStart = -1;

  const evaluateSpan = (a: number, b: number) => {
    if (b - a < 10) return;

    let pathDist = 0;
    let sumSpd = 0;
    const count = b - a + 1;
    for (let k = a; k <= b; k++) {
      if (k > a) pathDist += distM[k];
      sumSpd += smoothSpeedKmh[k];
    }
    if (pathDist < 200.0) return;

    const chord = haversineMeters(rawPts[a].lat, rawPts[a].lon, rawPts[b].lat, rawPts[b].lon);
    const linearity = pathDist > 0 ? chord / pathDist : 0;
    const meanSpd = sumSpd / count;
    let varSum = 0;
    for (let k = a; k <= b; k++) {
      const diff = smoothSpeedKmh[k] - meanSpd;
      varSum += diff * diff;
    }
    const cv = meanSpd > 0 ? Math.sqrt(varSum / count) / meanSpd : 1;

    let hasLiftBefore = false;
    for (let k = a - 1; k >= 0; k--) {
      if (rawPts[k].segIndex !== rawPts[a].segIndex) break;
      if (rawPts[a].timeMs - rawPts[k].timeMs > 20_000) break;
      if (segType[k] === 2) {
        hasLiftBefore = true;
        break;
      }
    }

    let hasLiftAfter = false;
    for (let k = b + 1; k < n; k++) {
      if (rawPts[k].segIndex !== rawPts[b].segIndex) break;
      if (rawPts[k].timeMs - rawPts[b].timeMs > 20_000) break;
      if (segType[k] === 2) {
        hasLiftAfter = true;
        break;
      }
    }

    const isStandaloneGondola = pathDist >= 400.0 && linearity >= 0.995 && cv <= 0.07;
    const isFlankedGondolaDip =
      hasLiftBefore && hasLiftAfter && pathDist >= 200.0 && linearity >= 0.985 && cv <= 0.085;

    if (isStandaloneGondola || isFlankedGondolaDip) {
      for (let k = a; k <= b; k++) {
        segType[k] = 2;
      }
    }
  };

  for (let i = 0; i < n; i++) {
    const inSpeedBand = smoothSpeedKmh[i] >= 10.5 && smoothSpeedKmh[i] <= 24.5;
    const contiguous =
      spanStart !== -1 &&
      rawPts[i].segIndex === rawPts[i - 1].segIndex &&
      (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000 <= 30.0;

    if (inSpeedBand) {
      if (spanStart === -1) {
        spanStart = i;
      } else if (!contiguous) {
        evaluateSpan(spanStart, i - 1);
        spanStart = i;
      }
    } else if (spanStart !== -1) {
      evaluateSpan(spanStart, i - 1);
      spanStart = -1;
    }
  }
  if (spanStart !== -1) {
    evaluateSpan(spanStart, n - 1);
  }
}

function computeTrackMetrics(
  rawPts: RawTrackPoint[],
  applyOutlierCaps: boolean,
  localOffsetMin: number,
  pistes?: ResortPisteWay[]
): ComputedMetricsResult {
  const n = rawPts.length;
  let minLat = 90;
  let maxLat = -90;
  let minLon = 180;
  let maxLon = -180;
  let minEle = 99999;
  let maxEle = -99999;
  let startTimeMs = 0;
  let endTimeMs = 0;

  for (const p of rawPts) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
    if (p.ele > 1 && p.ele < minEle) minEle = p.ele;
    if (p.ele > maxEle) maxEle = p.ele;
    if (p.timeMs > 0 && (startTimeMs === 0 || p.timeMs < startTimeMs)) startTimeMs = p.timeMs;
    if (p.timeMs > endTimeMs) endTimeMs = p.timeMs;
  }
  if (minEle > maxEle) {
    minEle = 0;
    maxEle = 0;
  }

  const distM = new Float64Array(n);
  const instSpeedKmh = new Float64Array(n);
  const smoothSpeedKmh = new Float64Array(n);
  const smoothEle = new Float64Array(n);

  // Gap-aware smooth elevation (5-point window within segment)
  for (let i = 0; i < n; i++) {
    let sumE = rawPts[i].ele > 0 ? rawPts[i].ele : 0;
    let cntE = rawPts[i].ele > 0 ? 1 : 0;
    for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
      const dt = (rawPts[j + 1].timeMs - rawPts[j].timeMs) / 1000;
      const d = haversineMeters(rawPts[j].lat, rawPts[j].lon, rawPts[j + 1].lat, rawPts[j + 1].lon);
      if (rawPts[j].segIndex !== rawPts[i].segIndex || dt > 45.0 || d > 80.0) break;
      if (rawPts[j].ele > 0) {
        sumE += rawPts[j].ele;
        cntE++;
      }
    }
    for (let j = i + 1; j <= Math.min(n - 1, i + 2); j++) {
      const dt = (rawPts[j].timeMs - rawPts[j - 1].timeMs) / 1000;
      const d = haversineMeters(rawPts[j - 1].lat, rawPts[j - 1].lon, rawPts[j].lat, rawPts[j].lon);
      if (rawPts[j].segIndex !== rawPts[i].segIndex || dt > 45.0 || d > 80.0) break;
      if (rawPts[j].ele > 0) {
        sumE += rawPts[j].ele;
        cntE++;
      }
    }
    smoothEle[i] =
      cntE > 0
        ? sumE / cntE
        : rawPts[i].ele > 0
        ? rawPts[i].ele
        : i > 0 && smoothEle[i - 1] > 0
        ? smoothEle[i - 1]
        : 0;
  }

  if (applyOutlierCaps) {
    let sMin = 99999;
    let sMax = -99999;
    for (let i = 0; i < n; i++) {
      if (smoothEle[i] > 1 && smoothEle[i] < sMin) sMin = smoothEle[i];
      if (smoothEle[i] > sMax) sMax = smoothEle[i];
    }
    if (sMin <= sMax) {
      minEle = sMin;
      maxEle = sMax;
    }
  }

  for (let i = 1; i < n; i++) {
    if (rawPts[i].segIndex !== rawPts[i - 1].segIndex) {
      distM[i] = 0;
      instSpeedKmh[i] = 0;
      continue;
    }
    let d = haversineMeters(rawPts[i - 1].lat, rawPts[i - 1].lon, rawPts[i].lat, rawPts[i].lon);
    const dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000;
    if (applyOutlierCaps) {
      if (dt > 0 && d / dt > 36.0) d = 0;
      else if (dt <= 0 && d > 20.0) d = 0;
    }
    distM[i] = d;
    if (dt >= 0.4 && dt <= 60.0) {
      const sp = (d / dt) * 3.6;
      instSpeedKmh[i] = !applyOutlierCaps || sp <= 125.0 ? sp : 0;
    }
  }

  if (applyOutlierCaps) {
    for (let i = 1; i < n - 1; i++) {
      if (instSpeedKmh[i] > 50.0) {
        const nbrs: number[] = [];
        for (let k = Math.max(1, i - 6); k <= Math.min(n - 1, i + 6); k++) {
          if (Math.abs(k - i) <= 1 || rawPts[k].segIndex !== rawPts[i].segIndex) continue;
          const dt = (rawPts[k].timeMs - rawPts[k - 1].timeMs) / 1000;
          if (dt > 0 && dt <= 30.0) nbrs.push(instSpeedKmh[k]);
        }
        if (nbrs.length >= 4) {
          nbrs.sort((a, b) => a - b);
          const med = nbrs[Math.floor(nbrs.length / 2)];
          if (instSpeedKmh[i] > med * 1.45 && instSpeedKmh[i] - med > 18.0) {
            const dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000;
            instSpeedKmh[i] = med * 1.15;
            distM[i] = (instSpeedKmh[i] / 3.6) * Math.max(0, dt);
          }
        }
      }
    }
  }

  // Rolling ~6-second window for smooth ski speed
  for (let i = 0; i < n; i++) {
    let left = i;
    while (
      left > 0 &&
      rawPts[left - 1].segIndex === rawPts[i].segIndex &&
      rawPts[i].timeMs - rawPts[left].timeMs < 3000 &&
      i - left < 6
    ) {
      left--;
    }
    let right = i;
    while (
      right < n - 1 &&
      rawPts[right + 1].segIndex === rawPts[i].segIndex &&
      rawPts[right].timeMs - rawPts[i].timeMs < 3000 &&
      right - i < 6
    ) {
      right++;
    }

    let winDist = 0;
    for (let k = left + 1; k <= right; k++) winDist += distM[k];
    const winDt = (rawPts[right].timeMs - rawPts[left].timeMs) / 1000;
    let sp = instSpeedKmh[i];
    if (winDt >= 2.0) sp = (winDist / winDt) * 3.6;
    if (applyOutlierCaps && sp > 118.0) sp = 0;
    smoothSpeedKmh[i] = sp;
  }

  // Segment classification & top speed detection
  const segType = new Int8Array(n);
  const gradeArr = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    let l = i;
    while (
      l > 0 &&
      rawPts[l - 1].segIndex === rawPts[i].segIndex &&
      rawPts[i].timeMs - rawPts[l].timeMs < 15000 &&
      i - l < 20
    ) {
      l--;
    }
    let r = i;
    while (
      r < n - 1 &&
      rawPts[r + 1].segIndex === rawPts[i].segIndex &&
      rawPts[r].timeMs - rawPts[i].timeMs < 15000 &&
      r - i < 20
    ) {
      r++;
    }

    const dEle = smoothEle[r] - smoothEle[l];
    let wDist = 0;
    for (let k = l + 1; k <= r; k++) wDist += distM[k];
    const grade = wDist > 20.0 ? dEle / wDist : 0;
    gradeArr[i] = grade;

    if (dEle < -5.0) segType[i] = 1;
    else if (dEle > 5.0) segType[i] = 2;
    else segType[i] = i > 0 ? segType[i - 1] : 1;
  }

  if (applyOutlierCaps) {
    reclassifyDownhillGondolas(rawPts, distM, smoothSpeedKmh, segType);
  }

  let maxSpeedSmoothed = 0;
  let maxSpeedRaw = 0;
  let maxSpeedIdx = 0;
  for (let i = 0; i < n; i++) {
    const sl = Math.max(0, i - 4);
    const sr = Math.min(n - 1, i + 4);
    const isDescendingNow = applyOutlierCaps
      ? smoothEle[sr] - smoothEle[sl] < -3.5 && gradeArr[i] <= -0.065
      : smoothEle[sr] - smoothEle[sl] < -2.0;

    if (segType[i] === 1 && isDescendingNow) {
      if (smoothSpeedKmh[i] > maxSpeedSmoothed) {
        maxSpeedSmoothed = smoothSpeedKmh[i];
        maxSpeedIdx = i;
      }
      if (instSpeedKmh[i] > maxSpeedRaw) maxSpeedRaw = instSpeedKmh[i];
    }
  }
  if (maxSpeedRaw < maxSpeedSmoothed) maxSpeedRaw = maxSpeedSmoothed;

  // Distance, vertical drop, moving time, and time-weighted speed zones
  let totalDistKm = 0;
  let skiDistKm = 0;
  let totalDescentM = 0;
  let totalAscentM = 0;
  let movingTimeSec = 0;
  let weightedSpeedSum = 0;
  let downhillMovingSec = 0;
  let szSlow = 0;
  let szCruise = 0;
  let szFast = 0;
  let szCharge = 0;

  let lastHysteresisEle = smoothEle[0];

  for (let i = 1; i < n; i++) {
    const isBreak = rawPts[i].segIndex !== rawPts[i - 1].segIndex;
    if (isBreak) {
      lastHysteresisEle = smoothEle[i];
      continue;
    }

    const dKm = distM[i] / 1000;
    totalDistKm += dKm;
    if (segType[i] === 1) skiDistKm += dKm;

    const dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000;
    if (dt > 0 && dt < 60 && smoothSpeedKmh[i] > 2.5) {
      movingTimeSec += dt;
      if (segType[i] === 1) {
        weightedSpeedSum += smoothSpeedKmh[i] * dt;
        downhillMovingSec += dt;
        const sp = smoothSpeedKmh[i];
        if (sp < 20) szSlow += dt;
        else if (sp < 40) szCruise += dt;
        else if (sp < 60) szFast += dt;
        else szCharge += dt;
      }
    }

    const diffE = smoothEle[i] - lastHysteresisEle;
    if (diffE <= -3.5) {
      totalDescentM += -diffE;
      lastHysteresisEle = smoothEle[i];
    } else if (diffE >= 3.5) {
      totalAscentM += diffE;
      lastHysteresisEle = smoothEle[i];
    }
  }

  const szTotal = Math.max(1, szSlow + szCruise + szFast + szCharge);
  const speedZones: SpeedZoneBreakdown =
    downhillMovingSec > 0
      ? {
          slow: Math.round((szSlow / szTotal) * 100),
          cruise: Math.round((szCruise / szTotal) * 100),
          fast: Math.round((szFast / szTotal) * 100),
          charge: Math.round((szCharge / szTotal) * 100)
        }
      : { slow: 25, cruise: 35, fast: 25, charge: 15 };

  // Identify raw run intervals before downsampling so run endpoints are guaranteed kept
  const rawRunIntervals = findRawRunIntervals(rawPts, smoothEle, smoothSpeedKmh, segType);
  const specialSet = new Set<number>([0, n - 1, maxSpeedIdx]);
  for (const iv of rawRunIntervals) {
    specialSet.add(iv.startRawIdx);
    specialSet.add(iv.endRawIdx);
    specialSet.add(iv.topSpeedIdx);
  }

  // Smart downsampling
  const points: CompactPoint[] = [];
  const rawToKeptIdx = new Int32Array(n);
  const minStepM = n > 6000 ? 7.5 : n > 3000 ? 4.5 : 2.0;
  let accumDist = 0;

  for (let i = 0; i < n; i++) {
    if (i > 0) accumDist += distM[i];
    const segBoundary =
      i > 0 &&
      (segType[i] !== segType[i - 1] ||
        rawPts[i].segIndex !== rawPts[i - 1].segIndex ||
        rawPts[i].timeMs - rawPts[i - 1].timeMs > 180000);
    const isSpecial = specialSet.has(i) || segBoundary;

    if (isSpecial || accumDist >= minStepM) {
      const tOff =
        rawPts[i].timeMs > startTimeMs ? Math.round((rawPts[i].timeMs - startTimeMs) / 1000) : 0;
      const pointSegType =
        i > 0 &&
        (rawPts[i].segIndex !== rawPts[i - 1].segIndex ||
          rawPts[i].timeMs - rawPts[i - 1].timeMs > 180000)
          ? -1
          : segType[i];
      points.push([
        Number(rawPts[i].lat.toFixed(5)),
        Number(rawPts[i].lon.toFixed(5)),
        Number(smoothEle[i].toFixed(1)),
        Number(smoothSpeedKmh[i].toFixed(1)),
        pointSegType,
        tOff
      ]);
      accumDist = 0;
    }
    rawToKeptIdx[i] = Math.max(0, points.length - 1);
  }

  const runs: SkiRunSegment[] = buildSkiRunSegments(
    rawRunIntervals,
    rawPts,
    smoothEle,
    smoothSpeedKmh,
    distM,
    startTimeMs,
    localOffsetMin,
    rawToKeptIdx,
    pistes
  );

  const runCount = runs.length > 0 ? runs.length : totalDescentM > 30 ? 1 : 0;
  const durationSec =
    endTimeMs > startTimeMs ? Math.round((endTimeMs - startTimeMs) / 1000) : Math.round(movingTimeSec);
  const avgSpeedKmh = downhillMovingSec > 0 ? weightedSpeedSum / downhillMovingSec : 0;

  return {
    startTimeMs,
    endTimeMs,
    points,
    summary: {
      center: [Number(((minLat + maxLat) / 2).toFixed(5)), Number(((minLon + maxLon) / 2).toFixed(5))],
      bounds: [
        [Number(minLat.toFixed(5)), Number(minLon.toFixed(5))],
        [Number(maxLat.toFixed(5)), Number(maxLon.toFixed(5))]
      ],
      durationSec,
      movingTimeSec: Math.round(movingTimeSec),
      totalDistanceKm: Number(totalDistKm.toFixed(2)),
      skiDistanceKm: Number((skiDistKm > 0 ? skiDistKm : totalDistKm).toFixed(2)),
      topSpeedKmh: Number(maxSpeedSmoothed.toFixed(1)),
      rawTopSpeedKmh: Number(maxSpeedRaw.toFixed(1)),
      avgSpeedKmh: Number(avgSpeedKmh.toFixed(1)),
      maxAltitudeM: Number(maxEle.toFixed(1)),
      minAltitudeM: Number(minEle.toFixed(1)),
      verticalDropM: Math.round(totalDescentM),
      totalAscentM: Math.round(totalAscentM),
      runCount,
      rawPointCount: n,
      topSpeedPoint: [
        Number(rawPts[maxSpeedIdx].lat.toFixed(5)),
        Number(rawPts[maxSpeedIdx].lon.toFixed(5)),
        Number(smoothEle[maxSpeedIdx].toFixed(1))
      ],
      runs,
      speedZones
    }
  };
}

function matchResort(points: RawTrackPoint[]): ResortDefinition | null {
  const sampleIdx = Math.min(points.length - 1, Math.floor(points.length * 0.1));
  const startLat = points[sampleIdx].lat;
  const startLon = points[sampleIdx].lon;

  let matchedResort: ResortDefinition | null = null;
  let bestDistKm = 999999;
  for (const r of KNOWN_RESORTS) {
    const dKm = haversineMeters(startLat, startLon, r.lat, r.lon) / 1000;
    if (dKm < 20 && dKm < bestDistKm) {
      bestDistKm = dKm;
      matchedResort = r;
    }
  }
  return matchedResort;
}

function deriveLocalDateAndSeason(
  startTimeMs: number,
  localOffsetMin: number
): { date: string; season: string } {
  const effectiveMs = startTimeMs > 0 ? startTimeMs + localOffsetMin * 60000 : Date.now();
  const d = new Date(effectiveMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const seasonStart = month >= 9 ? year : year - 1;
  return {
    date: d.toISOString().slice(0, 10),
    season: `${seasonStart}/${seasonStart + 1}`
  };
}

export function matchResortForGpx(xmlText: string): ResortDefinition | null {
  const { points } = extractGpxPoints(xmlText);
  if (points.length < 5) return null;
  return matchResort(points);
}

export function parseGpxXml(
  xmlText: string,
  fileName: string,
  options: ParseGpxOptions = {}
): ParsedGpxResult | null {
  const extracted = extractGpxPoints(xmlText);
  if (extracted.points.length < 5) return null;

  const matchedResort = matchResort(extracted.points);
  const filterRes = filterSkiTrack(extracted.points);
  const localOffsetMin =
    extracted.localOffsetMin !== null
      ? extracted.localOffsetMin
      : -new Date(extracted.points[0].timeMs || Date.now()).getTimezoneOffset();

  const filteredMetrics = computeTrackMetrics(
    filterRes.filteredPts,
    true,
    localOffsetMin,
    options.pistes
  );
  const hasRemoved = filterRes.removedCount > 0;
  const unfilteredMetrics = hasRemoved
    ? computeTrackMetrics(extracted.points, false, localOffsetMin, options.pistes)
    : null;

  const { date, season } = deriveLocalDateAndSeason(
    filteredMetrics.startTimeMs,
    localOffsetMin
  );
  const cleanFileBase = fileName.replace(/\.gpx$/i, '');
  const id =
    options.id ||
    `${options.idPrefix || 'upload'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const track: SkiTrackDataset = {
    id,
    fileName,
    relPath: options.relPath || `uploaded/${fileName}`,
    name: extracted.gpxName || cleanFileBase.replace(/_/g, ' '),
    resortId: matchedResort
      ? matchedResort.id
      : `custom-${cleanFileBase.slice(0, 12).toLowerCase().replace(/[^a-z0-9-]/g, '')}`,
    resortName: matchedResort ? matchedResort.name : cleanFileBase.replace(/_/g, ' '),
    resortState: matchedResort ? matchedResort.state : '',
    resortCountry: matchedResort ? matchedResort.country : 'Uploaded',
    resortRegion: matchedResort ? matchedResort.region : 'Custom',
    season,
    date,
    startTimeMs: filteredMetrics.startTimeMs,
    localOffsetMin,
    durationSec: filteredMetrics.summary.durationSec,
    movingTimeSec: filteredMetrics.summary.movingTimeSec,
    isDuplicate: Boolean(options.isDuplicate),
    duplicateReason: options.duplicateReason || '',
    center: filteredMetrics.summary.center,
    bounds: filteredMetrics.summary.bounds,
    totalDistanceKm: filteredMetrics.summary.totalDistanceKm,
    skiDistanceKm: filteredMetrics.summary.skiDistanceKm,
    topSpeedKmh: filteredMetrics.summary.topSpeedKmh,
    rawTopSpeedKmh: filteredMetrics.summary.rawTopSpeedKmh,
    avgSpeedKmh: filteredMetrics.summary.avgSpeedKmh,
    maxAltitudeM: filteredMetrics.summary.maxAltitudeM,
    minAltitudeM: filteredMetrics.summary.minAltitudeM,
    verticalDropM: filteredMetrics.summary.verticalDropM,
    totalAscentM: filteredMetrics.summary.totalAscentM,
    runCount: filteredMetrics.summary.runCount,
    rawPointCount: filteredMetrics.summary.rawPointCount,
    topSpeedPoint: filteredMetrics.summary.topSpeedPoint,
    runs: filteredMetrics.summary.runs,
    speedZones: filteredMetrics.summary.speedZones,
    filteredPointsRemoved: filterRes.removedCount,
    glitchPointsRemoved: filterRes.glitchCount,
    vehiclePointsRemoved: filterRes.vehicleCount,
    ...(unfilteredMetrics ? { unfiltered: unfilteredMetrics.summary } : {})
  };

  const geometry: TrackGeometryPayload = {
    id,
    points: filteredMetrics.points,
    ...(unfilteredMetrics ? { unfilteredPoints: unfilteredMetrics.points } : {})
  };

  return { track, geometry };
}
