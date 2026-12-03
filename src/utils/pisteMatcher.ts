import { DifficultySource, ResortPisteWay, SkiRunDifficulty } from '../types/gpx';

export interface PisteMatchResult {
  difficulty: SkiRunDifficulty;
  difficultySource: DifficultySource;
  trailNames: string[];
  offPistePct?: number;
  isGlade: boolean;
}

const DIFF_ORDER: Record<SkiRunDifficulty, number> = {
  green: 0,
  blue: 1,
  black: 2,
  'double-black': 3
};

const ORDER_TO_DIFF: SkiRunDifficulty[] = ['green', 'blue', 'black', 'double-black'];

function bumpDifficulty(diff: SkiRunDifficulty): SkiRunDifficulty {
  const idx = Math.min(3, DIFF_ORDER[diff] + 1);
  return ORDER_TO_DIFF[idx];
}

function harderDifficulty(a: SkiRunDifficulty, b: SkiRunDifficulty): SkiRunDifficulty {
  return DIFF_ORDER[a] >= DIFF_ORDER[b] ? a : b;
}

/**
 * Ray-casting point-in-polygon check for closed piste areas (e.g. bowls, glade zones).
 */
function isPointInPolygon(lat: number, lon: number, coords: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = coords.length - 1; i < coords.length; j = i++) {
    const yi = coords[i][0];
    const xi = coords[i][1];
    const yj = coords[j][0];
    const xj = coords[j][1];
    const intersect =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Fast local equirectangular distance (in meters) from point P to segment AB.
 */
function pointToSegmentMeters(
  pLat: number,
  pLon: number,
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number
): number {
  const mPerDegLat = 111195;
  const mPerDegLon = 111195 * Math.cos((pLat * Math.PI) / 180);

  const ax = (aLon - pLon) * mPerDegLon;
  const ay = (aLat - pLat) * mPerDegLat;
  const bx = (bLon - pLon) * mPerDegLon;
  const by = (bLat - pLat) * mPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    return Math.hypot(ax, ay);
  }
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(cx, cy);
}

const MATCH_RADIUS_M = 38.0;
const BBOX_PAD_DEG = 0.0006; // ~66m padding around piste bounding boxes

/**
 * Matches a ski run's GPS trajectory against cached OSM resort pistes & glade zones.
 * Falls back to NSAA pitch-calculated difficulty when unmapped or mostly off-piste,
 * and flags/adjusts off-piste glade excursions off named slopes.
 */
export function matchRunToPistes(
  runPts: Array<{ lat: number; lon: number }>,
  pistes: ResortPisteWay[] | undefined,
  calculatedDifficulty: SkiRunDifficulty,
  maxGradePct: number
): PisteMatchResult {
  if (!pistes || pistes.length === 0 || runPts.length === 0) {
    return {
      difficulty: calculatedDifficulty,
      difficultySource: 'calculated',
      trailNames: [],
      isGlade: false
    };
  }

  // Sample up to 60 evenly spaced points along the run
  const maxSamples = 60;
  const samples: Array<{ lat: number; lon: number }> = [];
  if (runPts.length <= maxSamples) {
    samples.push(...runPts);
  } else {
    const step = runPts.length / maxSamples;
    for (let i = 0; i < maxSamples; i++) {
      samples.push(runPts[Math.min(runPts.length - 1, Math.floor(i * step))]);
    }
  }

  let matchedCount = 0;
  let offPisteCount = 0;
  let namedGladeCount = 0;
  const trailHits = new Map<string, number>();
  const diffHits: Record<SkiRunDifficulty, number> = {
    green: 0,
    blue: 0,
    black: 0,
    'double-black': 0
  };

  for (const pt of samples) {
    let bestWay: ResortPisteWay | null = null;
    let bestDist = Infinity;

    for (const way of pistes) {
      const [[minLat, minLon], [maxLat, maxLon]] = way.bounds;
      if (
        pt.lat < minLat - BBOX_PAD_DEG ||
        pt.lat > maxLat + BBOX_PAD_DEG ||
        pt.lon < minLon - BBOX_PAD_DEG ||
        pt.lon > maxLon + BBOX_PAD_DEG
      ) {
        continue;
      }

      if (way.isArea && isPointInPolygon(pt.lat, pt.lon, way.coords)) {
        bestWay = way;
        bestDist = 0;
        break;
      }

      const coords = way.coords;
      for (let i = 1; i < coords.length; i++) {
        const d = pointToSegmentMeters(
          pt.lat,
          pt.lon,
          coords[i - 1][0],
          coords[i - 1][1],
          coords[i][0],
          coords[i][1]
        );
        if (d < bestDist) {
          bestDist = d;
          bestWay = way;
        }
      }
    }

    if (bestWay && bestDist <= MATCH_RADIUS_M) {
      matchedCount++;
      if (bestWay.isGlade) namedGladeCount++;
      if (bestWay.name) {
        trailHits.set(bestWay.name, (trailHits.get(bestWay.name) || 0) + 1);
      }
      if (bestWay.difficulty) {
        diffHits[bestWay.difficulty]++;
      }
    } else {
      offPisteCount++;
    }
  }

  const totalSamples = samples.length;
  const matchedRatio = matchedCount / totalSamples;
  const offPistePct = Math.round((offPisteCount / totalSamples) * 100);
  const matchedGladePct = Math.round((namedGladeCount / totalSamples) * 100);

  // Top 1-2 trail names (requiring at least 2 hits or 10% of run)
  const sortedTrails = Array.from(trailHits.entries())
    .filter(([, hits]) => hits >= 2 || hits / totalSamples >= 0.1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([name]) => name);

  // Pick hardest official difficulty accounting for >= 15% of matched points (or >= 3 hits)
  let officialDiff: SkiRunDifficulty | null = null;
  const totalDiffHits =
    diffHits.green + diffHits.blue + diffHits.black + diffHits['double-black'];
  if (totalDiffHits > 0) {
    for (const candidate of ['double-black', 'black', 'blue', 'green'] as SkiRunDifficulty[]) {
      const hits = diffHits[candidate];
      if (hits >= 3 || hits / totalDiffHits >= 0.15) {
        officialDiff = candidate;
        break;
      }
    }
    if (!officialDiff) {
      // Fall back to plurality official difficulty
      officialDiff = (['double-black', 'black', 'blue', 'green'] as SkiRunDifficulty[]).reduce(
        (best, cur) => (diffHits[cur] > diffHits[best] ? cur : best),
        'green'
      );
    }
  }

  const isOffPiste = offPistePct >= 25;
  const isGlade = isOffPiste || matchedGladePct >= 20;

  if (matchedRatio >= 0.35 && officialDiff !== null) {
    if (!isOffPiste) {
      return {
        difficulty: officialDiff,
        difficultySource: 'official',
        trailNames: sortedTrails,
        offPistePct,
        isGlade
      };
    }

    // Skier ducked off a named slope into unmapped glades/woods
    let adjusted = harderDifficulty(officialDiff, calculatedDifficulty);
    if (
      (adjusted === 'green' || adjusted === 'blue') &&
      offPistePct >= 30 &&
      maxGradePct >= 25
    ) {
      adjusted = bumpDifficulty(adjusted);
    }
    return {
      difficulty: adjusted,
      difficultySource: 'official-glade',
      trailNames: sortedTrails,
      offPistePct,
      isGlade: true
    };
  }

  // Unmapped / mostly off-piste run -> fall back to NSAA pitch calculation
  return {
    difficulty: calculatedDifficulty,
    difficultySource: 'calculated',
    trailNames: sortedTrails,
    offPistePct,
    isGlade
  };
}
