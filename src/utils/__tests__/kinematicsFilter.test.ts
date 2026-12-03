import { describe, expect, it } from 'vitest';
import { filterSkiTrack, RawTrackPoint } from '../kinematicsFilter';

const BASE_LAT = 40.0;
const BASE_LON = -106.0;
const M_PER_DEG_LAT = 111195;

function moveNorth(lat: number, meters: number): number {
  return lat + meters / M_PER_DEG_LAT;
}

describe('filterSkiTrack', () => {
  it('removes GPS teleport jumps and 1-point triangle glitches', () => {
    const t0 = Date.parse('2025-02-01T10:00:00-07:00');
    const pts: RawTrackPoint[] = [];
    let lat = BASE_LAT;

    for (let i = 0; i < 20; i++) {
      // Normal downhill skiing at ~10 m/s (36 km/h)
      if (i === 10) {
        // Inject 1-point triangle teleport glitch 200m east and back
        pts.push({
          lat,
          lon: BASE_LON + 0.0025,
          ele: 3000 - i * 2,
          timeMs: t0 + i * 1000,
          segIndex: 0
        });
      } else {
        lat = moveNorth(lat, 10);
        pts.push({
          lat,
          lon: BASE_LON,
          ele: 3000 - i * 2,
          timeMs: t0 + i * 1000,
          segIndex: 0
        });
      }
    }

    const res = filterSkiTrack(pts);
    expect(res.glitchCount).toBeGreaterThanOrEqual(1);
    expect(res.cleanPts.length).toBeLessThan(pts.length);
  });

  it('trims post-ski highway car drive after the last chairlift and downhill run', () => {
    const t0 = Date.parse('2025-02-01T10:00:00-07:00');
    const pts: RawTrackPoint[] = [];
    let curTime = t0;
    let curLat = BASE_LAT;
    let curEle = 2500;

    // 1. Chairlift ride: 100s straight north at ~4.5 m/s, climbing +1.0 m/s (+100m total, ~22% grade)
    for (let i = 0; i < 100; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, 4.5);
      curEle += 1.0;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }

    // 2. Downhill ski run: 60s south-ish at ~12 m/s, dropping -1.6 m/s (-96m total)
    for (let i = 0; i < 60; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, -12.0);
      curEle -= 1.6;
      pts.push({ lat: curLat, lon: BASE_LON + (i % 4) * 0.00005, ele: curEle, timeMs: curTime, segIndex: 0 });
    }

    // 3. Car drive on highway: 80s flat at 25 m/s (90 km/h)
    for (let i = 0; i < 80; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, 25.0);
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }

    const res = filterSkiTrack(pts);
    expect(res.vehicleCount).toBeGreaterThan(50);
    expect(res.filteredPts.length).toBeLessThan(pts.length - 50);
  });

  it('splits sub-sessions across > 2 hour time gaps without crashing', () => {
    const t0 = Date.parse('2025-02-01T09:00:00-07:00');
    const pts: RawTrackPoint[] = [];
    let curLat = BASE_LAT;

    // Morning segment
    for (let i = 0; i < 25; i++) {
      curLat = moveNorth(curLat, 10);
      pts.push({ lat: curLat, lon: BASE_LON, ele: 3000 - i * 2, timeMs: t0 + i * 1000, segIndex: 0 });
    }
    // 3 hour gap (afternoon segment)
    const tAfternoon = t0 + 3 * 3600 * 1000;
    for (let i = 0; i < 25; i++) {
      curLat = moveNorth(curLat, 10);
      pts.push({ lat: curLat, lon: BASE_LON, ele: 2950 - i * 2, timeMs: tAfternoon + i * 1000, segIndex: 0 });
    }

    const res = filterSkiTrack(pts);
    expect(res.filteredPts.length).toBeGreaterThanOrEqual(40);
  });
});
