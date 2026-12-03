import { describe, expect, it } from 'vitest';
import { ResortPisteWay } from '../../types/gpx';
import { matchRunToPistes } from '../pisteMatcher';

const SAMPLE_PISTES: ResortPisteWay[] = [
  {
    name: 'Belt Parkway',
    difficulty: 'blue',
    isGlade: false,
    isArea: false,
    bounds: [
      [42.190, -74.225],
      [42.200, -74.220]
    ],
    coords: [
      [42.200, -74.222],
      [42.190, -74.222]
    ]
  },
  {
    name: 'Hellgate',
    difficulty: 'black',
    isGlade: false,
    isArea: false,
    bounds: [
      [42.195, -74.221],
      [42.200, -74.219]
    ],
    coords: [
      [42.200, -74.220],
      [42.195, -74.220]
    ]
  },
  {
    name: 'Base Runout',
    difficulty: 'green',
    isGlade: false,
    isArea: false,
    bounds: [
      [42.190, -74.221],
      [42.195, -74.219]
    ],
    coords: [
      [42.195, -74.220],
      [42.190, -74.220]
    ]
  }
];

describe('pisteMatcher', () => {
  it('matches an official Blue trail directly when on-piste', () => {
    const runPts = Array.from({ length: 20 }, (_, i) => ({
      lat: 42.200 - i * 0.00045,
      lon: -74.222
    }));

    const res = matchRunToPistes(runPts, SAMPLE_PISTES, 'green', 20);
    expect(res.difficulty).toBe('blue');
    expect(res.difficultySource).toBe('official');
    expect(res.trailNames).toContain('Belt Parkway');
    expect(res.isGlade).toBe(false);
  });

  it('picks the hardest significant official segment (Black pitch into Green runout -> Black)', () => {
    const runPts = [
      // 8 points on Hellgate (Black)
      ...Array.from({ length: 8 }, (_, i) => ({ lat: 42.200 - i * 0.0006, lon: -74.220 })),
      // 12 points on Base Runout (Green)
      ...Array.from({ length: 12 }, (_, i) => ({ lat: 42.1948 - i * 0.0004, lon: -74.220 }))
    ];

    const res = matchRunToPistes(runPts, SAMPLE_PISTES, 'blue', 32);
    expect(res.difficulty).toBe('black');
    expect(res.difficultySource).toBe('official');
    expect(res.trailNames).toContain('Hellgate');
  });

  it('detects off-piste glades excursion off a Blue trail and bumps difficulty upward', () => {
    const runPts = [
      // First half on Belt Parkway (Blue)
      ...Array.from({ length: 10 }, (_, i) => ({ lat: 42.200 - i * 0.0005, lon: -74.222 })),
      // Second half 150m off into unmapped woods/glades
      ...Array.from({ length: 10 }, (_, i) => ({ lat: 42.195 - i * 0.0005, lon: -74.225 }))
    ];

    const res = matchRunToPistes(runPts, SAMPLE_PISTES, 'blue', 34);
    expect(res.isGlade).toBe(true);
    expect(res.difficultySource).toBe('official-glade');
    expect(res.offPistePct).toBe(50);
    expect(res.difficulty).toBe('black');
  });

  it('falls back cleanly to NSAA calculation when resort has no cached pistes without false glade tagging', () => {
    const runPts = Array.from({ length: 20 }, (_, i) => ({
      lat: 40.0 - i * 0.0004,
      lon: -106.0
    }));

    const res = matchRunToPistes(runPts, [], 'blue', 30);
    expect(res.difficulty).toBe('blue');
    expect(res.difficultySource).toBe('calculated');
    expect(res.isGlade).toBe(false);
    expect(res.trailNames).toEqual([]);
  });
});
