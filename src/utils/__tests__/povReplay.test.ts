import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CompactPoint, ResortInfraData, ResortLiftWay, SkiRunSegment, SkiTrackDataset } from '../../types/gpx';
import { createGeoOrigin, DemGrid, latLonToLocalXZ, sampleElevation } from '../alpineTerrain';
import { createChairliftSystem, synthesizeMissingLiftsFromTracks } from '../alpineSceneBuilder';
import {
  bearingToCompass,
  computeBearingDeg,
  computePovCameraPose,
  createInitialSmoothState,
  destinationPoint,
  findRunAtTime,
  interpolateTrackAtTime,
  lerpAngleDeg,
  smoothTrackPointsForPlayback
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

  it('smooths zig-zag GPS jitter within strict 3m bound while preserving lifts and endpoints', () => {
    const noisy: CompactPoint[] = [];
    for (let i = 0; i < 10; i++) {
      const jitterLon = i === 0 || i === 9 ? 0 : (i % 2 === 0 ? 0.00007 : -0.00007); // ~5m zig-zag
      noisy.push([50.1 - i * 0.0001, -122.95 + jitterLon, 2200 - i * 3, 38, 1, i]);
    }
    // Append a chairlift segment that must stay untouched
    noisy.push([50.099, -122.95, 2200, 14, 2, 12]);
    noisy.push([50.0995, -122.9499, 2230, 14, 2, 18]);
    noisy.push([50.1, -122.9498, 2260, 14, 2, 24]);

    const smoothed = smoothTrackPointsForPlayback(noisy, 3.0);
    expect(smoothed.length).toBe(noisy.length);

    // Every point must stay strictly within 3.0m (+ tiny float margin) of its raw GPS coordinate
    for (let i = 0; i < noisy.length; i++) {
      const dev = haversineMeters(noisy[i][0], noisy[i][1], smoothed[i][0], smoothed[i][1]);
      expect(dev).toBeLessThanOrEqual(3.01);
    }

    // Segment endpoints and chairlifts must be preserved verbatim
    expect(smoothed[0][1]).toBe(noisy[0][1]);
    expect(smoothed[9][1]).toBe(noisy[9][1]);
    expect(smoothed[11][1]).toBe(noisy[11][1]);

    // Total zig-zag heading reversals drop dramatically on the smoothed downhill run
    const sumHeadingDiff = (pts: CompactPoint[], endIdx: number) => {
      let total = 0;
      for (let i = 1; i < endIdx; i++) {
        const b1 = computeBearingDeg(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
        const b2 = computeBearingDeg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
        let d = Math.abs(b2 - b1);
        if (d > 180) d = 360 - d;
        total += d;
      }
      return total;
    };

    expect(sumHeadingDiff(smoothed, 9)).toBeLessThan(sumHeadingDiff(noisy, 9) * 0.5);
  });

  it('evaluates Catmull-Rom curves smoothly with continuous tangentBearingDeg and signed turnRateRadPerSec', () => {
    // Moving South (180 deg) then turning RIGHT (clockwise) toward West (-lon, 270 deg)
    const rightTurn: CompactPoint[] = [
      [50.102, -122.95, 2400, 40, 1, 0],
      [50.101, -122.95, 2380, 40, 1, 5],
      [50.1, -122.95, 2360, 40, 1, 10],
      [50.1, -122.9515, 2340, 40, 1, 15],
      [50.1, -122.953, 2320, 40, 1, 20]
    ];

    // On smoothed L-turn, corner vertex rounds inward (lon < -122.95) and tangent transitions continuously
    const smoothedRight = smoothTrackPointsForPlayback(rightTurn, 3.0);
    const fPre = interpolateTrackAtTime(smoothedRight, 8.5, 60)!;
    const fApex = interpolateTrackAtTime(smoothedRight, 10, 60)!;
    const fPostRaw = interpolateTrackAtTime(rightTurn, 12.5, 60)!;

    expect(fApex.lon).toBeLessThan(-122.95);
    expect(fApex.tangentBearingDeg).toBeGreaterThan(fPre.tangentBearingDeg);
    expect(fApex.tangentBearingDeg).toBeGreaterThan(180);
    expect(fApex.tangentBearingDeg).toBeLessThan(260);
    expect(fApex.turnRateRadPerSec).toBeGreaterThan(0);
    // Raw Catmull-Rom smoothly bows south across the exit leg instead of sitting on the flat chord
    expect(fPostRaw.lat).toBeLessThan(50.1);
    expect(fPostRaw.lon).toBeLessThan(-122.95);
    expect(fPostRaw.turnRateRadPerSec).toBeGreaterThan(0);

    // Turning LEFT (counter-clockwise) from South (180 deg) toward East (+lon, 90 deg)
    const leftTurn: CompactPoint[] = [
      [50.102, -122.95, 2400, 40, 1, 0],
      [50.101, -122.95, 2380, 40, 1, 5],
      [50.1, -122.95, 2360, 40, 1, 10],
      [50.1, -122.9485, 2340, 40, 1, 15],
      [50.1, -122.947, 2320, 40, 1, 20]
    ];
    const fLeft = interpolateTrackAtTime(leftTurn, 10, 60)!;
    expect(fLeft.turnRateRadPerSec).toBeLessThan(0);
  });

  it('drops interpolated speed to zero during stationary intervals and track gaps without neighbor bleed', () => {
    // Mirrors Hunter Day 7 Run 1: fast skiing -> 30s stop (~5m drift) -> fast skiing -> 200s gap
    const pausedTrack: CompactPoint[] = [
      [42.201, -74.22, 800, 35, 1, 0],
      [42.2005, -74.22, 785, 36, 1, 4],
      [42.2, -74.22, 748.7, 1.0, 1, 10], // stop starts (dt=6s moving in, then 30s pause)
      [42.19996, -74.22, 743.1, 1.8, 1, 40], // dt = 30s, d ~ 4.4m (actual ~0.5 km/h)
      [42.199, -74.22, 715, 34, 1, 45],
      [42.198, -74.22, 680, 38, 1, 50],
      [42.198, -74.22, 680, 38, 1, 250] // >120s gap
    ];

    const smoothed = smoothTrackPointsForPlayback(pausedTrack, 3.0);
    // Raw speeds must not bleed from 36 km/h neighbors into the stop endpoints
    expect(smoothed[2][3]).toBeCloseTo(1.0, 5);
    expect(smoothed[3][3]).toBeCloseTo(1.8, 5);

    const midPause = interpolateTrackAtTime(smoothed, 25, 60)!;
    expect(midPause.speedKmh).toBe(0);

    const midGap = interpolateTrackAtTime(pausedTrack, 120, 60)!;
    expect(midGap.isGap).toBe(true);
    expect(midGap.speedKmh).toBe(0);
  });

  it('flags sustained aerial lifts with smooth clearance ramps while ignoring brief lodge specks', () => {
    const mixedLiftTrack: CompactPoint[] = [
      // Sustained aerial chairlift (~450 m long, +160 m vertical)
      [42.2042, -74.212, 500, 14, 2, 0],
      [42.203, -74.218, 560, 14, 2, 35],
      [42.2018, -74.224, 620, 14, 2, 70],
      [42.201, -74.229, 660, 14, 2, 105],
      // Brief base-lodge segType=2 speck (< 20 m span)
      [42.204, -74.211, 488, 2, 2, 300],
      [42.20405, -74.21105, 489, 2, 2, 308]
    ];

    const fBoard = interpolateTrackAtTime(mixedLiftTrack, 0.35, 60)!;
    const fMidLift = interpolateTrackAtTime(mixedLiftTrack, 52, 60)!;
    const fUnload = interpolateTrackAtTime(mixedLiftTrack, 104.65, 60)!;
    const fLodgeSpeck = interpolateTrackAtTime(mixedLiftTrack, 304, 60)!;

    expect(fBoard.isAerialLiftRide).toBe(true);
    expect(fBoard.liftClearanceFactor).toBeLessThan(0.25);

    expect(fMidLift.isAerialLiftRide).toBe(true);
    expect(fMidLift.liftClearanceFactor).toBeCloseTo(1, 5);

    expect(fUnload.isAerialLiftRide).toBe(true);
    expect(fUnload.liftClearanceFactor).toBeLessThan(0.25);

    expect(fLodgeSpeck.isAerialLiftRide).toBe(false);
    expect(fLodgeSpeck.liftClearanceFactor).toBe(0);
  });

  it('samples elevated haul cable positions for aerial chairlifts and ground level for magic carpets', () => {
    const origin = createGeoOrigin(
      [
        [42.198, -74.225],
        [42.206, -74.205]
      ],
      300
    );
    const cols = 17;
    const rows = 17;
    const grid: DemGrid = {
      origin,
      minX: -600,
      maxX: 600,
      minZ: -600,
      maxZ: 600,
      widthM: 1200,
      depthM: 1200,
      cols,
      rows,
      elevationsM: new Float32Array(cols * rows).fill(500),
      minEleM: 500,
      maxEleM: 500
    };

    const infra: ResortInfraData = {
      resortId: 'test-resort',
      lifts: [
        {
          name: 'Test Express',
          type: 'chair_lift',
          coords: [
            [42.204, -74.212],
            [42.201, -74.218]
          ]
        },
        {
          name: 'Beginner Carpet',
          type: 'magic_carpet',
          coords: [
            [42.2045, -74.208],
            [42.2038, -74.208]
          ]
        }
      ],
      buildings: []
    };

    const system = createChairliftSystem({
      grid,
      infra,
      tracks: [],
      exaggeration: 1.35
    });

    const [lx0, lz0] = latLonToLocalXZ(origin, 42.204, -74.212);
    const [lx1, lz1] = latLonToLocalXZ(origin, 42.201, -74.218);
    const midX = (lx0 + lx1) * 0.5;
    const midZ = (lz0 + lz1) * 0.5;
    const dirLen = Math.hypot(lx1 - lx0, lz1 - lz0) || 1;
    const chairSample = system.sampleLiftCable(
      midX,
      midZ,
      (lx1 - lx0) / dirLen,
      (lz1 - lz0) / dirLen,
      35
    );
    expect(chairSample).not.toBeNull();
    const groundY = (sampleElevation(grid, chairSample!.cablePos.x, chairSample!.cablePos.z) - grid.minEleM) * 1.35;
    expect(chairSample!.isSurface).toBe(false);
    expect(chairSample!.cablePos.y).toBeGreaterThan(groundY + 6);

    const [cx, cz] = latLonToLocalXZ(origin, 42.20415, -74.208);
    const carpetSample = system.sampleLiftCable(cx, cz, 0, 1, 35);
    expect(carpetSample).not.toBeNull();
    expect(carpetSample!.isSurface).toBe(true);
  });

  it('synthesizes missing straight aerial lifts from multi-lift GPX segments without duplicating covered OSM lifts', () => {
    const origin = createGeoOrigin(
      [
        [42.198, -74.235],
        [42.206, -74.208]
      ],
      300
    );
    const cols = 17;
    const rows = 17;
    const grid: DemGrid = {
      origin,
      minX: -1200,
      maxX: 1200,
      minZ: -1200,
      maxZ: 1200,
      widthM: 2400,
      depthM: 2400,
      cols,
      rows,
      elevationsM: new Float32Array(cols * rows).fill(500),
      minEleM: 500,
      maxEleM: 500
    };

    const existingLifts: ResortLiftWay[] = [
      {
        name: 'Broadway Express',
        type: 'chair_lift',
        coords: [
          [42.20383, -74.21082],
          [42.20066, -74.2207]
        ]
      },
      {
        name: 'F Lift',
        type: 'chair_lift',
        coords: [
          [42.19984, -74.22024],
          [42.20054, -74.2303]
        ]
      }
    ];

    // Simulate Hunter Day 9 two-lift ascent: old Broadway Quad (~55 m south of new Broadway Express) -> turns at mid-station onto covered F Lift
    const mkTrack = (id: string): SkiTrackDataset => {
      const pts: CompactPoint[] = [];
      let t = 60;
      for (let i = 0; i <= 10; i++) {
        const u = i / 10;
        pts.push([42.20374 - 0.00374 * u, -74.21081 - 0.00803 * u, 490 + 135 * u, 8.5, 2, t]);
        t += 45;
      }
      // Pause/turn at mid-station (t gap > 25s + direction change onto F Lift)
      t += 35;
      for (let i = 0; i <= 10; i++) {
        const u = i / 10;
        pts.push([42.19984 + 0.0007 * u, -74.22024 - 0.01006 * u, 625 + 310 * u, 8.5, 2, t]);
        t += 45;
      }
      return { id, points: pts } as SkiTrackDataset;
    };

    const synthesized = synthesizeMissingLiftsFromTracks(grid, existingLifts, [
      mkTrack('day-9'),
      mkTrack('day-9-repeat')
    ]);

    expect(synthesized).toHaveLength(1);
    expect(synthesized[0].type).toBe('chair_lift');
    expect(synthesized[0].coords.length).toBeGreaterThanOrEqual(8);
  });

  it('phase-locks haul loop chairs to RiderLiftSync across arbitrary playback speeds', () => {
    const origin = createGeoOrigin(
      [
        [42.198, -74.225],
        [42.206, -74.205]
      ],
      300
    );
    const cols = 17;
    const rows = 17;
    const grid: DemGrid = {
      origin,
      minX: -600,
      maxX: 600,
      minZ: -600,
      maxZ: 600,
      widthM: 1200,
      depthM: 1200,
      cols,
      rows,
      elevationsM: new Float32Array(cols * rows).fill(500),
      minEleM: 500,
      maxEleM: 500
    };

    const infra: ResortInfraData = {
      resortId: 'test-resort',
      lifts: [
        {
          name: 'Test Express',
          type: 'chair_lift',
          coords: [
            [42.204, -74.212],
            [42.201, -74.218]
          ]
        }
      ],
      buildings: []
    };

    const system = createChairliftSystem({ grid, infra, tracks: [], exaggeration: 1.35 });
    const [lx0, lz0] = latLonToLocalXZ(origin, 42.204, -74.212);
    const [lx1, lz1] = latLonToLocalXZ(origin, 42.201, -74.218);
    const dirLen = Math.hypot(lx1 - lx0, lz1 - lz0) || 1;
    const sample = system.sampleLiftCable(
      (lx0 + lx1) * 0.5,
      (lz0 + lz1) * 0.5,
      (lx1 - lx0) / dirLen,
      (lz1 - lz0) / dirLen,
      35
    )!;

    const chairsMesh = system.group.children.find(
      (c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh
    )!;
    expect(chairsMesh).toBeDefined();

    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const scl = new THREE.Vector3();

    // Synced to rider at midpoint: chair slot 0 is hidden (scale 0), other chairs keep safe distance regardless of simTimeSec
    system.updateAnimation(10, {
      loopId: sample.loopId,
      distFromStartM: sample.distFromStartM,
      active: true
    });
    chairsMesh.getMatrixAt(0, mat);
    mat.decompose(pos, q, scl);
    expect(Math.abs(mat.elements[0])).toBe(0);
    expect(Math.abs(mat.elements[5])).toBe(0);
    expect(Math.abs(mat.elements[10])).toBe(0);
    expect(pos.y).toBe(-9999);

    chairsMesh.getMatrixAt(1, mat);
    mat.decompose(pos, q, scl);
    expect(mat.elements[0] !== 0 || mat.elements[2] !== 0).toBe(true);
    expect(scl.x).toBeCloseTo(1, 5);
    const distAtT10 = pos.distanceTo(sample.cablePos);
    expect(distAtT10).toBeGreaterThan(45);

    const posAtT10 = pos.clone();
    system.updateAnimation(100, {
      loopId: sample.loopId,
      distFromStartM: sample.distFromStartM,
      active: true
    });
    chairsMesh.getMatrixAt(1, mat);
    mat.decompose(pos, q, scl);
    expect(pos.distanceTo(posAtT10)).toBeLessThan(1e-4);

    // Without riderSync, chairs advance smoothly along the cable with simTimeSec
    system.updateAnimation(100);
    chairsMesh.getMatrixAt(0, mat);
    mat.decompose(pos, q, scl);
    expect(mat.elements[0] !== 0 || mat.elements[2] !== 0).toBe(true);
    expect(scl.x).toBeCloseTo(1, 5);
    const freePos100 = pos.clone();
    system.updateAnimation(120);
    chairsMesh.getMatrixAt(0, mat);
    mat.decompose(pos, q, scl);
    expect(pos.distanceTo(freePos100)).toBeGreaterThan(20);
  });
});
