import { describe, expect, it } from 'vitest';
import { CompactPoint, SkiRunSegment } from '../../types/gpx';
import {
  bearingToCompass,
  computeBearingDeg,
  computePovCameraPose,
  createInitialSmoothState,
  destinationPoint,
  findRunAtTime,
  interpolateTrackAtTime,
  lerpAngleDeg
} from '../povReplay';
import { haversineMeters } from '../resorts';

const SAMPLE_POINTS: CompactPoint[] = [
  // Moving straight south downhill from 2400m to 2200m over 40s
  [50.1, -122.95, 2400, 30, 1, 0],
  [50.098, -122.95, 2350, 45, 1, 10],
  [50.096, -122.95, 2300, 55, 1, 20],
  [50.094, -122.95, 2250, 50, 1, 30],
  [50.092, -122.95, 2200, 35, 1, 40]
];

describe('povReplay utilities', () => {
  it('computes bearings and destination points accurately', () => {
    const north = computeBearingDeg(50.0, -122.95, 50.01, -122.95);
    expect(north).toBeCloseTo(0, 1);

    const south = computeBearingDeg(50.01, -122.95, 50.0, -122.95);
    expect(south).toBeCloseTo(180, 1);

    const east = computeBearingDeg(50.0, -122.95, 50.0, -122.94);
    expect(east).toBeCloseTo(90, 0);

    const [destLat, destLon] = destinationPoint(50.0, -122.95, 90, 150);
    const dist = haversineMeters(50.0, -122.95, destLat, destLon);
    expect(dist).toBeCloseTo(150, 0);
    expect(destLon).toBeGreaterThan(-122.95);
  });

  it('interpolates angles across the 359° -> 1° wraparound via shortest arc', () => {
    expect(lerpAngleDeg(350, 10, 0.5)).toBeCloseTo(0, 5);
    expect(lerpAngleDeg(10, 350, 0.5)).toBeCloseTo(0, 5);
    expect(lerpAngleDeg(355, 5, 0.25)).toBeCloseTo(357.5, 5);
    expect(bearingToCompass(0)).toBe('N');
    expect(bearingToCompass(180)).toBe('S');
    expect(bearingToCompass(270)).toBe('W');
    expect(bearingToCompass(44)).toBe('NE');
  });

  it('smoothly interpolates track frames between GPX points with look-ahead', () => {
    const frame = interpolateTrackAtTime(SAMPLE_POINTS, 15, 100);
    expect(frame).not.toBeNull();
    expect(frame!.lat).toBeCloseTo(50.097, 5);
    expect(frame!.lon).toBeCloseTo(-122.95, 5);
    expect(frame!.eleM).toBeCloseTo(2325, 1);
    expect(frame!.speedKmh).toBeCloseTo(50, 1);
    expect(frame!.bearingDeg).toBeCloseTo(180, 1);
    expect(frame!.gradePct).toBeLessThan(0); // downhill
    expect(frame!.slopeDeg).toBeLessThan(0);
    expect(frame!.isGap).toBe(false);

    // Look-ahead point should be ~100m south of current position
    const laDist = haversineMeters(
      frame!.lat,
      frame!.lon,
      frame!.lookAheadLat,
      frame!.lookAheadLon
    );
    expect(laDist).toBeCloseTo(100, 0);
  });

  it('extrapolates look-ahead cleanly at the end of a track', () => {
    const frame = interpolateTrackAtTime(SAMPLE_POINTS, 40, 120);
    expect(frame).not.toBeNull();
    expect(frame!.bearingDeg).toBeCloseTo(180, 1);
    const laDist = haversineMeters(
      frame!.lat,
      frame!.lon,
      frame!.lookAheadLat,
      frame!.lookAheadLon
    );
    expect(laDist).toBeCloseTo(120, 0);
  });

  it('handles track gaps without interpolating across breaks', () => {
    const gapped: CompactPoint[] = [
      [50.1, -122.95, 2400, 30, 1, 0],
      [50.05, -122.9, 2000, 20, -1, 600]
    ];
    const frame = interpolateTrackAtTime(gapped, 300, 100);
    expect(frame).not.toBeNull();
    expect(frame!.isGap).toBe(true);
    expect(frame!.lat).toBeCloseTo(50.1, 5);
  });

  it('computes smoothed POV and Chase camera poses above terrain', () => {
    const frame = interpolateTrackAtTime(SAMPLE_POINTS, 15, 120)!;
    const init = createInitialSmoothState();
    const queryEle = (_lngLat: [number, number], fallback: number) => fallback * 1.35;

    const povPose = computePovCameraPose(frame, 'pov', queryEle, init, 1 / 60);
    expect(povPose.fromAltM).toBeGreaterThan(frame.eleM * 1.35);
    expect(povPose.toAltM).toBeLessThan(povPose.fromAltM);
    expect(povPose.bearingDeg).toBeCloseTo(180, 1);
    expect(povPose.smoothState.initialized).toBe(true);

    const chasePose = computePovCameraPose(frame, 'chase', queryEle, povPose.smoothState, 1 / 60);
    // Switching mode resets smoothly and places chase camera further back & higher than POV
    expect(chasePose.fromAltM).toBeGreaterThan(povPose.fromAltM);
    expect(chasePose.smoothState.mode).toBe('chase');
  });

  it('finds the active run for a given elapsed time', () => {
    const runs = [
      { runNumber: 1, startTimeOffsetSec: 10, endTimeOffsetSec: 80 },
      { runNumber: 2, startTimeOffsetSec: 200, endTimeOffsetSec: 320 }
    ] as SkiRunSegment[];

    expect(findRunAtTime(runs, 5)).toBeNull();
    expect(findRunAtTime(runs, 45)?.runNumber).toBe(1);
    expect(findRunAtTime(runs, 200)?.runNumber).toBe(2);
  });

  it('immediately clears a convex ridge rising mid-sightline without underground clipping', () => {
    const frame = interpolateTrackAtTime(SAMPLE_POINTS, 15, 85)!;
    const flatSlopeEle = (lat: number) => (2400 - (50.1 - lat) * 25000) * 1.35;

    // Initialize smoothed state on clean slope
    const firstPose = computePovCameraPose(
      frame,
      'pov',
      (lngLat) => flatSlopeEle(lngLat[1]),
      createInitialSmoothState(),
      1 / 60,
      1.35
    );

    // Introduce a +30m convex ridge ~60m south of the skier along the sightline
    const ridgeLat = frame.lat - 0.00055;
    const queryWithRidge = (lngLat: [number, number]) => {
      const base = flatSlopeEle(lngLat[1]);
      const distFromRidgeM = Math.abs(lngLat[1] - ridgeLat) * 111195;
      return distFromRidgeM < 35 ? base + 30 : base;
    };

    const nextPose = computePovCameraPose(
      frame,
      'pov',
      queryWithRidge,
      firstPose.smoothState,
      1 / 60,
      1.35
    );

    const totalHorizM = haversineMeters(
      nextPose.fromLngLat[1],
      nextPose.fromLngLat[0],
      nextPose.toLngLat[1],
      nextPose.toLngLat[0]
    );
    const distToRidgeM = haversineMeters(
      nextPose.fromLngLat[1],
      nextPose.fromLngLat[0],
      ridgeLat,
      nextPose.fromLngLat[0]
    );
    const t = distToRidgeM / totalHorizM;
    const sightlineAltAtRidge = nextPose.fromAltM * (1 - t) + nextPose.toAltM * t;
    const ridgeGround = queryWithRidge([nextPose.fromLngLat[0], ridgeLat]);

    expect(sightlineAltAtRidge).toBeGreaterThan(ridgeGround);
  });

  it('lifts the camera above steep side-slopes within the eye clearance ring', () => {
    const frame = interpolateTrackAtTime(SAMPLE_POINTS, 15, 85)!;
    const baseEle = frame.eleM * 1.35;
    const querySideWall = (lngLat: [number, number], fallback: number) => {
      const sideOffsetM = Math.abs(lngLat[0] - frame.lon) * 111195 * Math.cos((frame.lat * Math.PI) / 180);
      return sideOffsetM > 8 ? fallback * 1.35 + 20 : fallback * 1.35;
    };

    const pose = computePovCameraPose(
      frame,
      'pov',
      querySideWall,
      createInitialSmoothState(),
      1 / 60,
      1.35
    );
    expect(pose.fromAltM).toBeGreaterThan(baseEle + 20);
  });

  it('produces realistic rider pitch and look distance on a 15-degree downhill run', () => {
    const downhill15: CompactPoint[] = [
      [50.1, -122.95, 2400, 45, 1, 0],
      [50.098, -122.95, 2340.3, 55, 1, 10],
      [50.096, -122.95, 2280.7, 60, 1, 20],
      [50.094, -122.95, 2221.0, 58, 1, 30],
      [50.092, -122.95, 2161.4, 48, 1, 40]
    ];
    const frame = interpolateTrackAtTime(downhill15, 15, 85)!;
    const querySlope = (lngLat: [number, number]) => {
      const metersSouth = (50.1 - lngLat[1]) * 111195;
      return (2400 - metersSouth * Math.tan((15 * Math.PI) / 180)) * 1.35;
    };

    const pose = computePovCameraPose(
      frame,
      'pov',
      querySlope,
      createInitialSmoothState(),
      1 / 60,
      1.35
    );

    const horizDistM = haversineMeters(
      pose.fromLngLat[1],
      pose.fromLngLat[0],
      pose.toLngLat[1],
      pose.toLngLat[0]
    );
    const dz = pose.fromAltM - pose.toAltM;
    const pitchDeg = 90 - Math.atan2(dz, horizDistM) * (180 / Math.PI);

    expect(horizDistM).toBeGreaterThanOrEqual(150);
    expect(horizDistM).toBeLessThanOrEqual(420);
    expect(pitchDeg).toBeGreaterThanOrEqual(65);
    expect(pitchDeg).toBeLessThanOrEqual(82);
  });

  it('keeps camera above terrain and within maxPitch on steep uphill chairlifts', () => {
    const uphillLift: CompactPoint[] = [
      [50.092, -122.95, 2000, 14, 2, 0],
      [50.094, -122.95, 2063.8, 14, 2, 20],
      [50.096, -122.95, 2127.6, 14, 2, 40],
      [50.098, -122.95, 2191.4, 14, 2, 60]
    ];
    const frame = interpolateTrackAtTime(uphillLift, 25, 85)!;
    const queryUphill = (lngLat: [number, number]) => {
      const metersNorth = (lngLat[1] - 50.092) * 111195;
      return (2000 + metersNorth * Math.tan((16 * Math.PI) / 180)) * 1.35;
    };

    const pose = computePovCameraPose(
      frame,
      'pov',
      queryUphill,
      createInitialSmoothState(),
      1 / 60,
      1.35
    );

    const horizDistM = haversineMeters(
      pose.fromLngLat[1],
      pose.fromLngLat[0],
      pose.toLngLat[1],
      pose.toLngLat[0]
    );
    const pitchDeg = 90 - Math.atan2(pose.fromAltM - pose.toAltM, horizDistM) * (180 / Math.PI);
    const eyeGround = queryUphill(pose.fromLngLat);

    expect(pose.fromAltM).toBeGreaterThan(eyeGround);
    expect(pose.toAltM).toBeLessThan(pose.fromAltM);
    expect(pitchDeg).toBeLessThanOrEqual(84);
  });
});
