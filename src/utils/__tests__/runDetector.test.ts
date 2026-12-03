import { describe, expect, it } from 'vitest';
import { RawTrackPoint } from '../kinematicsFilter';
import {
  buildSkiRunSegments,
  classifySlopeDifficulty,
  computePitchElevation,
  findRawRunIntervals
} from '../runDetector';

describe('runDetector', () => {
  it('classifies NSAA slope difficulty across green, blue, black, and double-black pitches', () => {
    expect(classifySlopeDifficulty(12, 18)).toBe('green');
    expect(classifySlopeDifficulty(18, 28)).toBe('blue');
    expect(classifySlopeDifficulty(29, 44)).toBe('black');
    expect(classifySlopeDifficulty(40, 58)).toBe('double-black');
  });

  it('computes exact horizontal grade without Pythagorean shrinkage and rejects single-step elevation glitches', () => {
    const t0 = Date.parse('2025-02-15T10:00:00-07:00');
    const rawPts: RawTrackPoint[] = [];
    const distM: number[] = [];
    const smoothEle: number[] = [];
    const smoothSpeed: number[] = [];
    const segType: number[] = [];

    // 25 points spaced 10m apart horizontally (240m total), dropping 2m per 10m = exact 20.0% grade
    const stepLat = 10 / 111195;
    for (let i = 0; i < 25; i++) {
      const ele = i === 12 ? 2976 - 25 : 3000 - i * 2; // Inject 25m single-point altitude glitch at i=12
      rawPts.push({
        lat: 40.0 + i * stepLat,
        lon: -106.0,
        ele,
        timeMs: t0 + i * 1000,
        segIndex: 0
      });
      distM.push(i === 0 ? 0 : 10);
      smoothEle.push(3000 - i * 2);
      smoothSpeed.push(36);
      segType.push(1);
    }

    const pitchEle = computePitchElevation(rawPts, Float64Array.from(distM));
    // Verify glitch at i=12 was clamped & smoothed rather than jumping 25m
    expect(pitchEle[12]).toBeGreaterThan(2970);

    const intervals = [{ startRawIdx: 0, endRawIdx: 24, topSpeedIdx: 10 }];
    const rawToKept = Int32Array.from(rawPts.map((_, idx) => idx));
    const runs = buildSkiRunSegments(
      intervals,
      rawPts,
      Float64Array.from(smoothEle),
      Float64Array.from(smoothSpeed),
      Float64Array.from(distM),
      t0,
      -420,
      rawToKept
    );

    expect(runs.length).toBe(1);
    // 48m drop / 240m horizontal = 20.0% (Blue under NSAA >=16% avg)
    expect(runs[0].avgGradePct).toBeCloseTo(20.0, 0);
    // Should stay close to ~20-25% after glitch clamping, never blowing up to 110%
    expect(runs[0].maxGradePct).toBeLessThan(26);
    expect(runs[0].difficulty).toBe('blue');
    expect(runs[0].difficultySource).toBe('calculated');
  });

  it('segments multiple runs separated by chairlifts and computes accurate vertical and speed', () => {
    const rawPts: RawTrackPoint[] = [];
    const eleArr: number[] = [];
    const spdArr: number[] = [];
    const distArr: number[] = [];
    const segTypeArr: number[] = [];

    const t0 = Date.parse('2025-02-15T10:00:00-07:00');
    let curTime = t0;
    let lat = 40.0;
    const stepLat = 10 / 111195;

    const pushPt = (ele: number, spdKmh: number, dist: number, sType: number) => {
      lat += stepLat;
      rawPts.push({ lat, lon: -106.0, ele, timeMs: curTime, segIndex: 0 });
      eleArr.push(ele);
      spdArr.push(spdKmh);
      distArr.push(dist);
      segTypeArr.push(sType);
      curTime += 1000;
    };

    // Run 1: 120m vertical drop over 30s
    for (let i = 0; i < 30; i++) {
      pushPt(3000 - i * 4, i === 15 ? 55 : 36, i === 0 ? 0 : 10, 1);
    }
    // Lift 1: +120m gain over 30s
    for (let i = 0; i < 30; i++) {
      pushPt(2884 + i * 4, 15, 5, 2);
    }
    // Run 2: 150m vertical drop over 30s
    for (let i = 0; i < 30; i++) {
      pushPt(3000 - i * 5, i === 10 ? 68 : 48, 12, 1);
    }

    const smoothEle = Float64Array.from(eleArr);
    const smoothSpeed = Float64Array.from(spdArr);
    const distM = Float64Array.from(distArr);
    const segType = Int8Array.from(segTypeArr);

    const intervals = findRawRunIntervals(rawPts, smoothEle, smoothSpeed, segType);
    expect(intervals.length).toBe(2);

    const rawToKept = Int32Array.from(rawPts.map((_, idx) => idx));
    const runs = buildSkiRunSegments(
      intervals,
      rawPts,
      smoothEle,
      smoothSpeed,
      distM,
      t0,
      -420,
      rawToKept
    );

    expect(runs.length).toBe(2);
    expect(runs[0].runNumber).toBe(1);
    expect(runs[0].verticalDropM).toBeGreaterThanOrEqual(110);
    expect(runs[0].topSpeedKmh).toBe(55);
    expect(runs[0].startClockTime).toBe('10:00');

    expect(runs[1].runNumber).toBe(2);
    expect(runs[1].verticalDropM).toBeGreaterThanOrEqual(140);
    expect(runs[1].topSpeedKmh).toBe(68);
  });

  it('rejects stationary barometer-drift and low-speed walking candidates', () => {
    const t0 = Date.parse('2025-01-04T14:00:00-05:00');
    const rawPts: RawTrackPoint[] = [];
    const eleArr: number[] = [];
    const spdArr: number[] = [];
    const distArr: number[] = [];
    const segTypeArr: number[] = [];

    // 20 points standing still (< 70m total, top speed 4 km/h) while barometer drifts -45m
    for (let i = 0; i < 20; i++) {
      rawPts.push({
        lat: 40.822 + (i % 2) * 0.00002,
        lon: -75.513,
        ele: 120 - i * 2.3,
        timeMs: t0 + i * 10000,
        segIndex: 0
      });
      eleArr.push(120 - i * 2.3);
      spdArr.push(i === 5 ? 4.0 : 1.5);
      distArr.push(i === 0 ? 0 : 3);
      segTypeArr.push(1);
    }

    const smoothEle = Float64Array.from(eleArr);
    const smoothSpeed = Float64Array.from(spdArr);
    const distM = Float64Array.from(distArr);
    const segType = Int8Array.from(segTypeArr);

    const intervals = findRawRunIntervals(rawPts, smoothEle, smoothSpeed, segType);
    const rawToKept = Int32Array.from(rawPts.map((_, idx) => idx));
    const runs = buildSkiRunSegments(
      intervals,
      rawPts,
      smoothEle,
      smoothSpeed,
      distM,
      t0,
      -300,
      rawToKept
    );
    expect(runs.length).toBe(0);
  });

  it('splits runs across prolonged stationary lodge pauses (>= 300s) and ends run upon entering a downhill gondola', () => {
    const rawPts: RawTrackPoint[] = [];
    const eleArr: number[] = [];
    const spdArr: number[] = [];
    const distArr: number[] = [];
    const segTypeArr: number[] = [];

    const t0 = Date.parse('2022-01-30T10:00:00-05:00');
    let curTime = t0;
    let lat = 44.5;
    const stepLat = 10 / 111195;

    const pushPt = (ele: number, spdKmh: number, dist: number, sType: number, dtMs = 1000, dLat = stepLat) => {
      lat += dLat;
      rawPts.push({ lat, lon: -72.78, ele, timeMs: curTime, segIndex: 0 });
      eleArr.push(ele);
      spdArr.push(spdKmh);
      distArr.push(dist);
      segTypeArr.push(sType);
      curTime += dtMs;
    };

    // Upper ski run: 200m drop over 20s
    for (let i = 0; i < 20; i++) {
      pushPt(1000 - i * 10, 40, i === 0 ? 0 : 10, 1);
    }
    // 10-minute stationary lodge break (600s within <10m)
    for (let i = 0; i < 12; i++) {
      pushPt(810, 0.5, 0.5, 1, 50_000, 0);
    }
    // Lower ski run: 180m drop over 20s
    for (let i = 0; i < 20; i++) {
      pushPt(810 - i * 9, 38, 10, 1);
    }
    // Downhill gondola (segType=2) for 40s dropping another 80m
    for (let i = 0; i < 40; i++) {
      pushPt(639 - i * 2, 16, 4.5, 2);
    }

    const smoothEle = Float64Array.from(eleArr);
    const smoothSpeed = Float64Array.from(spdArr);
    const distM = Float64Array.from(distArr);
    const segType = Int8Array.from(segTypeArr);

    const intervals = findRawRunIntervals(rawPts, smoothEle, smoothSpeed, segType);
    expect(intervals.length).toBe(2);

    const rawToKept = Int32Array.from(rawPts.map((_, idx) => idx));
    const runs = buildSkiRunSegments(
      intervals,
      rawPts,
      smoothEle,
      smoothSpeed,
      distM,
      t0,
      -300,
      rawToKept
    );
    expect(runs.length).toBe(2);
    // Neither run should include the 600s pause or the 40s downhill gondola
    expect(runs[0].durationSec).toBeLessThan(60);
    expect(runs[1].durationSec).toBeLessThan(60);
    expect(runs[1].endAltitudeM).toBeGreaterThan(625);
  });
});
