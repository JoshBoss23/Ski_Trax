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

  it('preserves downhill ski cat-track runouts at ~35 km/h and -5.5% to -6.5% grade', () => {
    const t0 = Date.parse('2025-02-24T10:26:00-08:00');
    const pts: RawTrackPoint[] = [];
    let curTime = t0;
    let curLat = BASE_LAT;
    let curEle = 2950;

    // Chairlift: 80s climbing +80m
    for (let i = 0; i < 80; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, 4.5);
      curEle += 1.0;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // Summit unload / skate: 10s slow transition at 1.5 m/s
    for (let i = 0; i < 10; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, -1.5);
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // Steep ski run: 40s at 15 m/s dropping -2.0 m/s
    for (let i = 0; i < 40; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, -15.0);
      curEle -= 2.0;
      pts.push({ lat: curLat, lon: BASE_LON + (i % 3) * 0.00004, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // Gentle cat-track runout: 60s at 9.8 m/s (~35.3 km/h) dropping -0.59 m/s (-6.0% grade)
    for (let i = 0; i < 60; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, -9.8);
      curEle -= 0.59;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }

    const res = filterSkiTrack(pts);
    expect(res.vehicleCount).toBe(0);
    expect(res.filteredPts.length).toBeGreaterThanOrEqual(170);
  });

  it('increments segIndex across mid-track dropped vehicle blocks and post-pause GPS wake-up snaps', () => {
    const t0 = Date.parse('2025-02-01T10:00:00-07:00');
    const pts: RawTrackPoint[] = [];
    let curTime = t0;
    let curLat = BASE_LAT;
    let curEle = 2500;

    // 1. Chairlift
    for (let i = 0; i < 60; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, 4.5);
      curEle += 1.5;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // 2. Ski run part A
    for (let i = 0; i < 30; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, -12.0);
      curEle -= 1.5;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // 3. Mid-track flat shuttle bus: 40s at 11 m/s (39.6 km/h) on 0% grade (440m)
    for (let i = 0; i < 40; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, -11.0);
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // 4. Ski run part B
    for (let i = 0; i < 30; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, -12.0);
      curEle -= 1.5;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // 5. 120s pause followed by stale point and 5s 135m wake-up snap (97 km/h)
    curTime += 120_000;
    curLat = moveNorth(curLat, -10.0);
    pts.push({ lat: curLat, lon: BASE_LON, ele: curEle - 2, timeMs: curTime, segIndex: 0 });
    curTime += 5000;
    curLat = moveNorth(curLat, -135.0);
    pts.push({ lat: curLat, lon: BASE_LON, ele: curEle - 8, timeMs: curTime, segIndex: 0 });
    for (let i = 0; i < 15; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, -10.0);
      curEle -= 1.5;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }

    const res = filterSkiTrack(pts);
    expect(res.vehicleCount).toBeGreaterThan(20);
    const segChanges = res.filteredPts.reduce(
      (acc, p, idx) => (idx > 0 && p.segIndex !== res.filteredPts[idx - 1].segIndex ? acc + 1 : acc),
      0
    );
    expect(segChanges).toBeGreaterThanOrEqual(2);
  });

  it('trims pre-lift car drive (including downhill approach) and discards orphan post-session tails', () => {
    const t0 = Date.parse('2026-01-23T08:30:00-05:00');
    const pts: RawTrackPoint[] = [];
    let curTime = t0;
    let curLat = BASE_LAT;
    let curEle = 500;

    // Pre-lift downhill approach road (-9% grade, ~36 km/h) -> could mimic ski run without pre-lift vehicle guard
    for (let i = 0; i < 25; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, 10.0);
      curEle -= 0.9;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // Pre-lift uphill road (+5% grade, ~36 km/h) -> flagged as vehicle before first lift
    for (let i = 0; i < 30; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, 10.0);
      curEle += 0.5;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // Park & walk to lift: 60s at 1 m/s
    for (let i = 0; i < 60; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, 1.0);
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // Chairlift + ski run
    for (let i = 0; i < 70; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, 4.5);
      curEle += 1.0;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    for (let i = 0; i < 40; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, -12.0);
      curEle -= 1.8;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // Orphan 4-point tail 2.4 hours later
    curTime += 8600 * 1000;
    for (let i = 0; i < 4; i++) {
      curTime += 2000;
      curLat = moveNorth(curLat, 1.0);
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }

    const res = filterSkiTrack(pts);
    // Pre-lift car drive (55 pts) and orphan tail (4 pts) should all be removed
    expect(res.filteredPts[0].timeMs).toBeGreaterThanOrEqual(t0 + 50 * 1000);
    expect(res.filteredPts[res.filteredPts.length - 1].timeMs).toBeLessThan(t0 + 1000 * 1000);
  });

  it('sanitizes sub-zero barometer plunges and stationary indoor barometer excursions', () => {
    const t0 = Date.parse('2025-01-05T10:00:00-05:00');
    const pts: RawTrackPoint[] = [];
    let curTime = t0;
    let curLat = BASE_LAT;

    // 1. Stationary lodge stay with sub-zero barometer plunge (110m -> -70m -> 110m)
    const plungeEles = [110, 110, 90, 60, 20, -40, -70, -60, -20, 30, 80, 108, 110];
    for (let i = 0; i < plungeEles.length; i++) {
      curTime += 5000;
      pts.push({ lat: curLat, lon: BASE_LON, ele: plungeEles[i], timeMs: curTime, segIndex: 0 });
    }
    // 2. Chairlift + ski run
    let curEle = 110;
    for (let i = 0; i < 60; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, 4.5);
      curEle += 1.5;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    for (let i = 0; i < 40; i++) {
      curTime += 1000;
      curLat = moveNorth(curLat, -12.0);
      curEle -= 2.0;
      pts.push({ lat: curLat, lon: BASE_LON, ele: curEle, timeMs: curTime, segIndex: 0 });
    }
    // 3. Stationary base lodge barometer drop (120m -> 70m -> 118m within 10m radius)
    const lodgeEles = [120, 115, 95, 78, 70, 75, 95, 115, 118];
    for (let i = 0; i < lodgeEles.length; i++) {
      curTime += 6000;
      pts.push({
        lat: moveNorth(curLat, (i % 2) * 2),
        lon: BASE_LON,
        ele: lodgeEles[i],
        timeMs: curTime,
        segIndex: 0
      });
    }

    const res = filterSkiTrack(pts);
    const minEle = Math.min(...res.cleanPts.map((p) => p.ele));
    expect(minEle).toBeGreaterThan(90);
  });
});
