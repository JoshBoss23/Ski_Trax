import { ResortPisteWay, SkiRunDifficulty, SkiRunSegment } from '../types/gpx';
import { RawTrackPoint } from './kinematicsFilter';
import { matchRunToPistes } from './pisteMatcher';

export interface RawRunInterval {
  startRawIdx: number;
  endRawIdx: number;
  topSpeedIdx: number;
}

/**
 * Classifies run difficulty from sustained pitch using NSAA-aligned grade guidelines:
 * - Green (Easier): < 25% (~14 deg) sustained
 * - Blue (More Difficult): 25-40% (~14-22 deg) sustained
 * - Black (Most Difficult): 40-55% (~22-29 deg) sustained
 * - Double Black (Extreme): >= 55% (~29 deg+) sustained
 */
export function classifySlopeDifficulty(avgGradePct: number, maxGradePct: number): SkiRunDifficulty {
  if (maxGradePct >= 55 || avgGradePct >= 38) return 'double-black';
  if (maxGradePct >= 40 || avgGradePct >= 28) return 'black';
  if (maxGradePct >= 25 || avgGradePct >= 16) return 'blue';
  return 'green';
}

function formatLocalClockTime(timeMs: number, localOffsetMin: number): string {
  if (timeMs <= 0) return '--:--';
  const d = new Date(timeMs + localOffsetMin * 60000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Produces a noise-resistant elevation array for pitch calculations by clamping
 * single-step GPS/barometer vertical spikes and applying an 11-point segment-aware smoother.
 */
export function computePitchElevation(rawPts: RawTrackPoint[], distM: Float64Array): Float64Array {
  const n = rawPts.length;
  const clampedEle = new Float64Array(n);
  for (let i = 0; i < n; i++) clampedEle[i] = rawPts[i].ele;

  for (let i = 1; i < n; i++) {
    if (rawPts[i].segIndex !== rawPts[i - 1].segIndex) continue;
    const dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000;
    if (dt > 0 && dt < 30) {
      const maxVert = Math.max(6.0, dt * 8.0, distM[i] * 1.15);
      const diff = clampedEle[i] - clampedEle[i - 1];
      if (Math.abs(diff) > maxVert) {
        clampedEle[i] = clampedEle[i - 1] + Math.sign(diff) * maxVert;
      }
    }
  }

  const pitchEle = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let cnt = 0;
    for (let j = Math.max(0, i - 5); j <= Math.min(n - 1, i + 5); j++) {
      if (rawPts[j].segIndex === rawPts[i].segIndex && clampedEle[j] > 0) {
        sum += clampedEle[j];
        cnt++;
      }
    }
    pitchEle[i] = cnt > 0 ? sum / cnt : clampedEle[i];
  }
  return pitchEle;
}

/**
 * First pass: identifies raw index intervals [startRawIdx, endRawIdx] for each downhill ski run
 * using elevation hysteresis and segment/time-gap boundaries so downsampling can preserve exact endpoints.
 */
export function findRawRunIntervals(
  rawPts: RawTrackPoint[],
  smoothEle: Float64Array,
  smoothSpeedKmh: Float64Array,
  segType: Int8Array
): RawRunInterval[] {
  const n = rawPts.length;
  if (n < 5) return [];

  const candidates: Array<{ start: number; end: number }> = [];
  let inRun = false;
  let peakEle = smoothEle[0];
  let peakIdx = 0;
  let runStartIdx = 0;
  let troughEle = smoothEle[0];
  let troughIdx = 0;
  let liftStartMs = -1;
  let pauseStartIdx = -1;
  let troughBeforePauseIdx = 0;

  const finalizeCandidate = (rawStart: number, rawEnd: number) => {
    let s = rawStart;
    let e = rawEnd;
    while (s < e - 2 && smoothSpeedKmh[s] < 3.0 && smoothEle[s] - smoothEle[s + 1] < 1.5) {
      s++;
    }
    while (e > s + 2 && smoothSpeedKmh[e] < 3.0 && smoothEle[e - 1] - smoothEle[e] < 1.5) {
      e--;
    }
    const drop = smoothEle[s] - smoothEle[e];
    if (drop >= 35.0 && e - s >= 3) {
      candidates.push({ start: s, end: e });
    }
  };

  for (let i = 1; i < n; i++) {
    const dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000;
    const isBreak = rawPts[i].segIndex !== rawPts[i - 1].segIndex || dt > 180;

    if (isBreak) {
      if (inRun) {
        finalizeCandidate(runStartIdx, troughIdx);
        inRun = false;
      }
      peakEle = smoothEle[i];
      peakIdx = i;
      troughEle = smoothEle[i];
      troughIdx = i;
      liftStartMs = -1;
      pauseStartIdx = -1;
      troughBeforePauseIdx = i;
      continue;
    }

    // Track prolonged stationary lodge pauses (>= 300s within 30m radius)
    if (smoothSpeedKmh[i] < 2.5) {
      if (pauseStartIdx === -1 || haversineChordMeters(rawPts[pauseStartIdx], rawPts[i]) > 30.0) {
        pauseStartIdx = i;
        troughBeforePauseIdx = troughIdx;
      } else if (rawPts[i].timeMs - rawPts[pauseStartIdx].timeMs >= 300_000) {
        if (inRun) {
          const endAt = troughIdx > pauseStartIdx ? Math.min(troughBeforePauseIdx, pauseStartIdx) : troughIdx;
          finalizeCandidate(runStartIdx, endAt);
          inRun = false;
        }
        peakEle = smoothEle[i];
        peakIdx = i;
        troughEle = smoothEle[i];
        troughIdx = i;
        liftStartMs = -1;
        pauseStartIdx = i;
        troughBeforePauseIdx = i;
        continue;
      }
    } else if (
      smoothSpeedKmh[i] >= 3.5 ||
      (pauseStartIdx !== -1 && haversineChordMeters(rawPts[pauseStartIdx], rawPts[i]) > 30.0)
    ) {
      pauseStartIdx = -1;
    }

    if (!inRun) {
      if (segType[i] === 2) {
        // Never anchor a ski run's start before or inside a lift / downhill gondola ride
        peakEle = smoothEle[i];
        peakIdx = i;
      } else if (smoothEle[i] >= peakEle) {
        peakEle = smoothEle[i];
        peakIdx = i;
      } else if (peakEle - smoothEle[i] >= 35.0 && segType[i] === 1) {
        inRun = true;
        runStartIdx = peakIdx;
        troughEle = smoothEle[i];
        troughIdx = i;
        liftStartMs = -1;
      }
    } else {
      if (segType[i] !== 2) {
        liftStartMs = -1;
        if (smoothEle[i] < troughEle) {
          troughEle = smoothEle[i];
          troughIdx = i;
        }
      } else if (liftStartMs < 0) {
        liftStartMs = rawPts[i].timeMs;
      }

      const climbedBack = smoothEle[i] - troughEle;
      const onLiftTooLong = liftStartMs >= 0 && rawPts[i].timeMs - liftStartMs >= 25_000;
      if (climbedBack >= 35.0 || (segType[i] === 2 && climbedBack >= 20.0) || onLiftTooLong) {
        finalizeCandidate(runStartIdx, troughIdx);
        inRun = false;
        peakEle = smoothEle[i];
        peakIdx = i;
        liftStartMs = -1;
      }
    }
  }

  if (inRun) {
    finalizeCandidate(runStartIdx, troughIdx);
  }

  if (candidates.length === 0) {
    let minI = 0;
    let maxI = 0;
    for (let i = 1; i < n; i++) {
      if (smoothEle[i] > smoothEle[maxI]) maxI = i;
      if (smoothEle[i] < smoothEle[minI]) minI = i;
    }
    if (maxI < minI && smoothEle[maxI] - smoothEle[minI] > 30.0) {
      candidates.push({ start: maxI, end: minI });
    }
  }

  return candidates.map(({ start, end }) => {
    let topIdx = start;
    let bestSpd = -1;
    for (let i = start; i <= end; i++) {
      const sl = Math.max(start, i - 3);
      const sr = Math.min(end, i + 3);
      const descending =
        smoothEle[sr] - smoothEle[sl] < -1.5 || smoothEle[start] - smoothEle[end] >= 30;
      if (descending && smoothSpeedKmh[i] > bestSpd) {
        bestSpd = smoothSpeedKmh[i];
        topIdx = i;
      }
    }
    return {
      startRawIdx: start,
      endRawIdx: end,
      topSpeedIdx: topIdx
    };
  });
}

function haversineChordMeters(a: RawTrackPoint, b: RawTrackPoint): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/**
 * Second pass: computes corrected horizontal-distance pitch, NSAA difficulty,
 * and matches against cached OSM resort pistes & glades when available.
 */
export function buildSkiRunSegments(
  intervals: RawRunInterval[],
  rawPts: RawTrackPoint[],
  smoothEle: Float64Array,
  smoothSpeedKmh: Float64Array,
  distM: Float64Array,
  startTimeMs: number,
  localOffsetMin: number,
  rawToKeptIdx: Int32Array,
  pistes?: ResortPisteWay[]
): SkiRunSegment[] {
  const runs: SkiRunSegment[] = [];
  const pitchEle = computePitchElevation(rawPts, distM);

  for (const iv of intervals) {
    const s = iv.startRawIdx;
    const e = iv.endRawIdx;
    if (e <= s) continue;

    let distSumM = 0;
    let minLat = 90;
    let maxLat = -90;
    let minLon = 180;
    let maxLon = -180;
    let movingSec = 0;
    let weightedSpeedSum = 0;

    for (let i = s; i <= e; i++) {
      const p = rawPts[i];
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;

      if (i > s) {
        distSumM += distM[i];
        const dt = (rawPts[i].timeMs - rawPts[i - 1].timeMs) / 1000;
        if (dt > 0 && dt < 60 && smoothSpeedKmh[i] > 2.5) {
          movingSec += dt;
          weightedSpeedSum += smoothSpeedKmh[i] * dt;
        }
      }
    }

    const startAlt = smoothEle[s];
    const endAlt = smoothEle[e];
    const verticalDropM = Math.max(0, startAlt - endAlt);
    const distanceKm = distSumM / 1000;
    const topSpeedKmh = smoothSpeedKmh[iv.topSpeedIdx] || 0;
    const avgSpeedKmh = movingSec > 0 ? weightedSpeedSum / movingSec : 0;

    if (distanceKm < 0.15 || verticalDropM < 30) continue;
    if (topSpeedKmh < 15.0 || avgSpeedKmh < 6.0) continue;
    const runChordM = haversineChordMeters(rawPts[s], rawPts[e]);
    if (runChordM < 40.0 && distanceKm < 0.4 && topSpeedKmh < 20.0) continue;

    // Sustained pitch calculation using 2D horizontal distance directly
    const useShortWin = distSumM < 120.0;
    const targetWinM = useShortWin ? 50.0 : 100.0;
    const minWinM = useShortWin ? 35.0 : 80.0;
    const minChordM = useShortWin ? 25.0 : 55.0;

    const windowGrades: number[] = [];
    for (let i = s; i <= e; i++) {
      let winDist = 0;
      let r = i;
      while (r < e && winDist < targetWinM) {
        r++;
        winDist += distM[r];
      }
      if (winDist >= minWinM) {
        const dtWin = (rawPts[r].timeMs - rawPts[i].timeMs) / 1000;
        const chord = haversineChordMeters(rawPts[i], rawPts[r]);
        if (chord >= minChordM && dtWin > 0 && dtWin < 90) {
          const drop = pitchEle[i] - pitchEle[r];
          if (drop > 4.0) {
            windowGrades.push((drop / winDist) * 100);
          }
        }
      }
    }

    const avgGradePct = distSumM > 20 ? Math.min(95, (verticalDropM / distSumM) * 100) : 0;

    let sustainedMaxGrade = avgGradePct;
    if (windowGrades.length > 0) {
      windowGrades.sort((a, b) => a - b);
      const p98Idx = Math.min(windowGrades.length - 1, Math.floor((windowGrades.length - 1) * 0.98));
      sustainedMaxGrade = windowGrades[p98Idx];
    }
    const clampedMaxGradePct = Math.min(95, Math.max(avgGradePct, sustainedMaxGrade));

    const calculatedDifficulty = classifySlopeDifficulty(avgGradePct, clampedMaxGradePct);
    const runGeoPts = rawPts.slice(s, e + 1);
    const pisteMatch = matchRunToPistes(
      runGeoPts,
      pistes,
      calculatedDifficulty,
      clampedMaxGradePct
    );

    const startOff = rawPts[s].timeMs > startTimeMs ? Math.round((rawPts[s].timeMs - startTimeMs) / 1000) : 0;
    const endOff = rawPts[e].timeMs > startTimeMs ? Math.round((rawPts[e].timeMs - startTimeMs) / 1000) : startOff;
    const rawDuration = endOff > startOff ? endOff - startOff : Math.round(movingSec);

    runs.push({
      runNumber: runs.length + 1,
      startIdx: Math.max(0, rawToKeptIdx[s]),
      endIdx: Math.max(0, rawToKeptIdx[e]),
      startTimeOffsetSec: startOff,
      endTimeOffsetSec: endOff,
      durationSec: Math.max(1, rawDuration),
      startClockTime: formatLocalClockTime(rawPts[s].timeMs, localOffsetMin),
      distanceKm: Number(distanceKm.toFixed(2)),
      verticalDropM: Math.round(verticalDropM),
      startAltitudeM: Number(startAlt.toFixed(1)),
      endAltitudeM: Number(endAlt.toFixed(1)),
      topSpeedKmh: Number(topSpeedKmh.toFixed(1)),
      avgSpeedKmh: Number(avgSpeedKmh.toFixed(1)),
      avgGradePct: Number(avgGradePct.toFixed(1)),
      maxGradePct: Number(clampedMaxGradePct.toFixed(1)),
      difficulty: pisteMatch.difficulty,
      difficultySource: pisteMatch.difficultySource,
      ...(pisteMatch.trailNames.length > 0 ? { trailNames: pisteMatch.trailNames } : {}),
      ...(pisteMatch.offPistePct !== undefined ? { offPistePct: pisteMatch.offPistePct } : {}),
      ...(pisteMatch.isGlade ? { isGlade: true } : {}),
      bounds: [
        [Number(minLat.toFixed(5)), Number(minLon.toFixed(5))],
        [Number(maxLat.toFixed(5)), Number(maxLon.toFixed(5))]
      ],
      topSpeedPoint: [
        Number(rawPts[iv.topSpeedIdx].lat.toFixed(5)),
        Number(rawPts[iv.topSpeedIdx].lon.toFixed(5)),
        Number(smoothEle[iv.topSpeedIdx].toFixed(1))
      ]
    });
  }

  return runs;
}
