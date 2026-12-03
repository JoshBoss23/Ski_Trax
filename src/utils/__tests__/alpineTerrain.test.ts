import { describe, expect, it } from 'vitest';
import {
  CanopyHeightMap,
  DemGrid,
  chooseDemZoom,
  classifySatelliteCanopy,
  computeAllometricTreeScales,
  createGeoOrigin,
  decodeTerrariumPixel,
  generateChunkedTreePlacements,
  generateTreePlacements,
  latLonToLocalXZ,
  latLonToMercator,
  localXZToLatLon,
  mercatorToLatLon,
  sampleCanopyHeightMap,
  sampleElevation,
  sampleNormal
} from '../alpineTerrain';
import { ResortPisteWay } from '../../types/gpx';

describe('alpineTerrain utilities', () => {
  it('projects lat/lon to right-handed ENU local XZ and back accurately', () => {
    const origin = createGeoOrigin(
      [
        [42.195, -74.244],
        [42.211, -74.206]
      ],
      1000
    );

    const [x0, z0] = latLonToLocalXZ(origin, origin.originLat, origin.originLon);
    expect(x0).toBeCloseTo(0, 6);
    expect(z0).toBeCloseTo(0, 6);

    // East is +X, North is -Z
    const [xEast, zNorth] = latLonToLocalXZ(origin, origin.originLat + 0.01, origin.originLon + 0.01);
    expect(xEast).toBeGreaterThan(0);
    expect(zNorth).toBeLessThan(0);

    const [rtLat, rtLon] = localXZToLatLon(origin, xEast, zNorth);
    expect(rtLat).toBeCloseTo(origin.originLat + 0.01, 6);
    expect(rtLon).toBeCloseTo(origin.originLon + 0.01, 6);
  });

  it('selects Terrarium zoom 15 for compact resorts like Hunter and zoom 14 for huge bounds', () => {
    const hunterOrigin = createGeoOrigin(
      [
        [42.19547, -74.24379],
        [42.21079, -74.20621]
      ],
      1350
    );
    expect(chooseDemZoom(hunterOrigin.bounds, 64)).toBe(15);

    const hugeOrigin = createGeoOrigin(
      [
        [50.0, -123.1],
        [50.25, -122.7]
      ],
      2000
    );
    expect(chooseDemZoom(hugeOrigin.bounds, 64)).toBe(14);
  });

  it('decodes AWS Terrarium RGB pixels to meters', () => {
    // Sea level: 32768 => r=128, g=0, b=0
    expect(decodeTerrariumPixel(128, 0, 0)).toBeCloseTo(0, 5);
    // 1000.5 m: 33768.5 => r=131, g=232, b=128
    expect(decodeTerrariumPixel(131, 232, 128)).toBeCloseTo(1000.5, 2);
  });

  it('samples bilinear elevation and unit surface normal on a sloped plane', () => {
    const origin = createGeoOrigin(
      [
        [42.19, -74.24],
        [42.21, -74.21]
      ],
      0
    );
    const cols = 17;
    const rows = 17;
    const minX = -200;
    const maxX = 200;
    const minZ = -200;
    const maxZ = 200;
    const elevationsM = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      const z = minZ + (r / (rows - 1)) * (maxZ - minZ);
      for (let c = 0; c < cols; c++) {
        const x = minX + (c / (cols - 1)) * (maxX - minX);
        // Planar slope rising +0.25 in X
        elevationsM[r * cols + c] = 500 + 0.25 * x + 0.0 * z;
      }
    }
    const grid: DemGrid = {
      origin,
      minX,
      maxX,
      minZ,
      maxZ,
      widthM: 400,
      depthM: 400,
      cols,
      rows,
      elevationsM,
      minEleM: 450,
      maxEleM: 550
    };

    expect(sampleElevation(grid, 40, 20)).toBeCloseTo(510, 3);
    const [nx, ny, nz] = sampleNormal(grid, 0, 0, 1);
    expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
    expect(nx).toBeLessThan(0);
    expect(ny).toBeGreaterThan(0.95);
    expect(Math.abs(nz)).toBeLessThan(1e-5);
  });

  it('classifies satellite evergreen canopy vs cleared runs in both summer and winter tiles', () => {
    // Summer dark conifer vs bright cleared grass/dirt
    const forestSummer = classifySatelliteCanopy(28, 58, 32, false);
    const clearedSummer = classifySatelliteCanopy(165, 168, 128, false);
    expect(forestSummer).toBeGreaterThan(0.6);
    expect(clearedSummer).toBe(0);

    // Winter dark pine cluster vs snow
    const forestWinter = classifySatelliteCanopy(45, 52, 48, true);
    const snowWinter = classifySatelliteCanopy(230, 238, 245, true);
    expect(forestWinter).toBeGreaterThan(0.6);
    expect(snowWinter).toBe(0);
  });

  it('keeps trees off groomed piste masks and steep cliffs while preserving sparse glade trees', () => {
    const origin = createGeoOrigin(
      [
        [42.198, -74.226],
        [42.202, -74.220]
      ],
      100
    );
    const cols = 33;
    const rows = 33;
    const minX = -300;
    const maxX = 300;
    const minZ = -300;
    const maxZ = 300;
    const elevationsM = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = minX + (c / (cols - 1)) * 600;
        // Steep cliff on far right (x > 180)
        elevationsM[r * cols + c] = x > 180 ? 500 + (x - 180) * 1.6 : 500;
      }
    }
    const grid: DemGrid = {
      origin,
      minX,
      maxX,
      minZ,
      maxZ,
      widthM: 600,
      depthM: 600,
      cols,
      rows,
      elevationsM,
      minEleM: 500,
      maxEleM: 700
    };

    const splatSize = 128;
    const splatData = new Uint8Array(splatSize * splatSize * 4);
    for (let py = 0; py < splatSize; py++) {
      for (let px = 0; px < splatSize; px++) {
        const x = minX + (px / (splatSize - 1)) * 600;
        const idx = (py * splatSize + px) * 4;
        // Center strip (-40..40) is cleared groomed piste => canopy 0
        if (Math.abs(x) < 40) {
          splatData[idx] = 255;
          splatData[idx + 2] = 0;
        } else if (x < -120) {
          // Left glade zone => moderate sparse canopy
          splatData[idx + 1] = 240;
          splatData[idx + 2] = 85;
        } else {
          // Forested flank => high canopy
          splatData[idx + 2] = 220;
        }
      }
    }

    const dummyPistes: ResortPisteWay[] = [
      {
        name: 'Main Run',
        difficulty: 'blue',
        isGlade: false,
        isArea: false,
        bounds: [
          [42.199, -74.223],
          [42.201, -74.223]
        ],
        coords: [
          [42.199, -74.223],
          [42.201, -74.223]
        ]
      }
    ];

    const res = generateTreePlacements({
      grid,
      splatData,
      splatSize,
      pistes: dummyPistes,
      tracks: [],
      nearRadiusM: 650
    });

    expect(res.nearTrees.length).toBeGreaterThan(10);
    for (const t of res.nearTrees) {
      expect(Math.abs(t.x)).toBeGreaterThanOrEqual(35);
      expect(t.x).toBeLessThan(185); // blocked on steep cliff
    }
  });

  it('uses local texture variance to distinguish speckled mixed forest from smooth grass', () => {
    const smoothMixed = classifySatelliteCanopy(110, 125, 102, false, 0.05);
    const bumpyMixed = classifySatelliteCanopy(110, 125, 102, false, 0.55);
    const smoothGrass = classifySatelliteCanopy(165, 172, 132, false, 0.05);

    expect(bumpyMixed).toBeGreaterThan(smoothMixed + 0.25);
    expect(bumpyMixed).toBeGreaterThan(0.6);
    expect(smoothGrass).toBe(0);
  });

  it('partitions dense corridor-priority trees into valid spatial chunks without piste intrusions', () => {
    const origin = createGeoOrigin(
      [
        [42.195, -74.230],
        [42.205, -74.216]
      ],
      100
    );
    const cols = 49;
    const rows = 49;
    const minX = -600;
    const maxX = 600;
    const minZ = -600;
    const maxZ = 600;
    const elevationsM = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = minX + (c / (cols - 1)) * 1200;
        elevationsM[r * cols + c] = x > 260 ? 500 + (x - 260) * 1.6 : 500;
      }
    }
    const grid: DemGrid = {
      origin,
      minX,
      maxX,
      minZ,
      maxZ,
      widthM: 1200,
      depthM: 1200,
      cols,
      rows,
      elevationsM,
      minEleM: 500,
      maxEleM: 900
    };

    const splatSize = 256;
    const splatData = new Uint8Array(splatSize * splatSize * 4);
    for (let py = 0; py < splatSize; py++) {
      for (let px = 0; px < splatSize; px++) {
        const x = minX + (px / (splatSize - 1)) * 1200;
        const idx = (py * splatSize + px) * 4;
        if (Math.abs(x) < 40) {
          splatData[idx] = 255;
          splatData[idx + 2] = 0;
        } else {
          splatData[idx + 2] = 230;
        }
      }
    }

    const dummyPistes: ResortPisteWay[] = [
      {
        name: 'Center Run',
        difficulty: 'blue',
        isGlade: false,
        isArea: false,
        bounds: [
          [42.196, -74.223],
          [42.204, -74.223]
        ],
        coords: [
          [42.196, -74.223],
          [42.204, -74.223]
        ]
      }
    ];

    const res = generateChunkedTreePlacements({
      grid,
      splatData,
      splatSize,
      pistes: dummyPistes,
      tracks: []
    });

    const summed = res.chunks.reduce((sum, c) => sum + c.trees.length, 0);
    expect(res.totalTrees).toBe(summed);
    expect(res.corridorTrees).toBeGreaterThan(res.outerTrees);
    expect(res.chunks.length).toBeGreaterThan(10);

    for (const chunk of res.chunks) {
      expect(chunk.minY).toBeLessThanOrEqual(chunk.maxY);
      expect(chunk.halfX).toBeGreaterThan(0);
      expect(chunk.halfZ).toBeGreaterThan(0);
      for (const t of chunk.trees) {
        expect(Math.abs(t.x)).toBeGreaterThanOrEqual(35);
        expect(t.x).toBeLessThan(268);
        expect(Math.abs(t.x - chunk.cx)).toBeLessThanOrEqual(chunk.halfX + 0.01);
        expect(Math.abs(t.z - chunk.cz)).toBeLessThanOrEqual(chunk.halfZ + 0.01);
      }
    }
  });

  it('decodes Web Mercator CanopyHeightMap with North-up orientation and heightScale', () => {
    const lat = 42.203;
    const lon = -74.225;
    const [mx, my] = latLonToMercator(lat, lon);
    const [rtLat, rtLon] = mercatorToLatLon(mx, my);
    expect(rtLat).toBeCloseTo(lat, 6);
    expect(rtLon).toBeCloseTo(lon, 6);

    const [minX, minY] = latLonToMercator(42.19, -74.24);
    const [maxX, maxY] = latLonToMercator(42.21, -74.21);
    const width = 4;
    const height = 4;
    const data = new Uint8ClampedArray(width * height * 4);
    // Row 0 is North (maxY): encode height = 18m (72), cover = 100% (255), peak = 21m (84)
    for (let x = 0; x < width; x++) {
      const idx = x * 4;
      data[idx] = 72;
      data[idx + 1] = 255;
      data[idx + 2] = 84;
      data[idx + 3] = 255;
    }
    // Row 3 is South (minY): encode height = 6m (24), cover = 50% (128), peak = 8m (32)
    for (let x = 0; x < width; x++) {
      const idx = (3 * width + x) * 4;
      data[idx] = 24;
      data[idx + 1] = 128;
      data[idx + 2] = 32;
      data[idx + 3] = 255;
    }

    const chm: CanopyHeightMap = {
      width,
      height,
      mercatorBounds: { minX, maxX, minY, maxY },
      heightScale: 0.25,
      data
    };

    const northSample = sampleCanopyHeightMap(chm, 42.209, -74.225);
    expect(northSample.heightM).toBeCloseTo(18, 2);
    expect(northSample.cover01).toBeCloseTo(1, 2);
    expect(northSample.peakHeightM).toBeCloseTo(21, 2);

    const southSample = sampleCanopyHeightMap(chm, 42.191, -74.225);
    expect(southSample.heightM).toBeCloseTo(6, 2);
    expect(southSample.cover01).toBeCloseTo(0.5, 1);
    expect(southSample.peakHeightM).toBeCloseTo(8, 2);

    const outOfBounds = sampleCanopyHeightMap(chm, 43.0, -74.225);
    expect(outOfBounds.heightM).toBe(0);
    expect(outOfBounds.cover01).toBe(0);
    expect(outOfBounds.peakHeightM).toBe(0);
  });

  it('computes realistic forestry-allometric heightScale and slender widthScale', () => {
    const tall = computeAllometricTreeScales(22, 0.5);
    const sapling = computeAllometricTreeScales(4, 0.5);

    expect(tall.heightScale).toBeCloseTo(22 / 9.2, 2);
    // A 22 m tree stays relatively slender (~3.26 m crown radius / 2.85 m base radius = ~1.14)
    expect(tall.widthScale).toBeGreaterThan(0.9);
    expect(tall.widthScale).toBeLessThan(1.3);
    expect(tall.heightScale).toBeGreaterThan(tall.widthScale * 1.6);

    expect(sapling.heightScale).toBeCloseTo(4 / 9.2, 2);
    expect(sapling.widthScale).toBeGreaterThan(0.35);
    expect(sapling.widthScale).toBeLessThan(0.65);
  });

  it('anchors trees on 1m CHM crown peaks, preserves mid-trail wooded islands, and clears runs', () => {
    const origin = createGeoOrigin(
      [
        [42.195, -74.230],
        [42.205, -74.216]
      ],
      100
    );
    const cols = 33;
    const rows = 33;
    const minX = -400;
    const maxX = 400;
    const minZ = -400;
    const maxZ = 400;
    const elevationsM = new Float32Array(cols * rows).fill(500);
    const grid: DemGrid = {
      origin,
      minX,
      maxX,
      minZ,
      maxZ,
      widthM: 800,
      depthM: 800,
      cols,
      rows,
      elevationsM,
      minEleM: 500,
      maxEleM: 500
    };

    const [latSW, lonSW] = localXZToLatLon(origin, minX, maxZ);
    const [latNE, lonNE] = localXZToLatLon(origin, maxX, minZ);
    const [cMinX, cMinY] = latLonToMercator(latSW, lonSW);
    const [cMaxX, cMaxY] = latLonToMercator(latNE, lonNE);

    const size = 128;
    const splatData = new Uint8Array(size * size * 4);
    const chmData = new Uint8ClampedArray(size * size * 4);

    for (let py = 0; py < size; py++) {
      const z = maxZ - (py / (size - 1)) * 800; // note CHM row 0 = North (minZ), row size-1 = South (maxZ)
      const chmZ = minZ + (py / (size - 1)) * 800;
      void z;
      for (let px = 0; px < size; px++) {
        const x = minX + (px / (size - 1)) * 800;
        const idx = (py * size + px) * 4;

        // Splat is Y = minZ..maxZ matching grid
        const isIslandSplat = Math.abs(x) <= 16 && Math.abs(chmZ) <= 35;
        const isClearedRunSplat = Math.abs(x) < 60 && !isIslandSplat;

        splatData[idx + 2] = isClearedRunSplat ? 0 : 220;

        // CHM row 0 = North (minZ), which actually matches chmZ = minZ + (py/(size-1))*(maxZ-minZ)!
        // Because in ENU -Z is North (minZ) and +Z is South (maxZ), so py=0 is North=minZ=maxY!
        if (!isClearedRunSplat) {
          const hByte = isIslandSplat ? 56 : 80; // 14 m island, 20 m forest flanks
          chmData[idx] = hByte;
          chmData[idx + 1] = 240; // ~94% cover
          chmData[idx + 2] = (px % 2 === 0 && py % 2 === 0) ? hByte : 0; // peaks every ~12m
          chmData[idx + 3] = 255;
        }
      }
    }

    const chm: CanopyHeightMap = {
      width: size,
      height: size,
      mercatorBounds: { minX: cMinX, maxX: cMaxX, minY: cMinY, maxY: cMaxY },
      heightScale: 0.25,
      data: chmData
    };

    const res = generateChunkedTreePlacements({
      grid,
      splatData,
      splatSize: size,
      pistes: [],
      tracks: [],
      canopyMap: chm
    });

    expect(res.totalTrees).toBeGreaterThan(50);
    let islandTrees = 0;
    for (const chunk of res.chunks) {
      for (const t of chunk.trees) {
        expect(t.widthScale).toBeDefined();
        const inIsland = Math.abs(t.x) <= 24 && Math.abs(t.z) <= 44;
        if (inIsland) {
          islandTrees++;
        } else {
          // Outside the wooded island, cleared ski run |x| < 52 remains tree-free
          if (Math.abs(t.x) < 52 && Math.abs(t.z) > 46) {
            throw new Error(`Unexpected tree inside cleared ski run at x=${t.x}, z=${t.z}`);
          }
        }
      }
    }
    expect(islandTrees).toBeGreaterThan(0);
  });
});
