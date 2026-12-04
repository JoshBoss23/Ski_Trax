import { describe, expect, it } from 'vitest';
import {
  ALPINE_FOREST_DENSITY_PRESETS,
  CanopyHeightMap,
  DemGrid,
  chooseDemZoom,
  classifySatelliteCanopy,
  computeAllometricTreeScales,
  createGeoOrigin,
  decodeTerrariumPixel,
  generateChunkedTreePlacements,
  generateTreePlacements,
  getDeciduousProbability,
  getResortDeciduousMix,
  latLonToLocalXZ,
  latLonToMercator,
  localXZToLatLon,
  mercatorToLatLon,
  sampleCanopyHeightMap,
  sampleElevation,
  sampleNormal
} from '../alpineTerrain';
import { ALPINE_LIGHTING_PRESETS, computeAlpineFogDensity } from '../alpineSceneBuilder';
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

  it('selects Terrarium zoom 15 for compact resorts and steps down cleanly to keep stitched tiles <= 64 on huge resorts', () => {
    const hunterOrigin = createGeoOrigin(
      [
        [42.19547, -74.24379],
        [42.21079, -74.20621]
      ],
      1350
    );
    expect(chooseDemZoom(hunterOrigin.bounds, 64)).toBe(15);

    const mammothOrigin = createGeoOrigin(
      [
        [37.619, -119.064],
        [37.669, -118.999]
      ],
      1350
    );
    expect(chooseDemZoom(mammothOrigin.bounds, 64)).toBe(14);

    const whistlerOrigin = createGeoOrigin(
      [
        [50.03, -123.02],
        [50.14, -122.84]
      ],
      1350
    );
    expect(chooseDemZoom(whistlerOrigin.bounds, 64)).toBe(13);

    const hugeOrigin = createGeoOrigin(
      [
        [50.0, -123.1],
        [50.25, -122.7]
      ],
      2000
    );
    expect(chooseDemZoom(hugeOrigin.bounds, 64)).toBe(12);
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

  it('computes ecological deciduous forest probability by region and elevation', () => {
    // Same (x, z) coordinates isolate the elevation gradient cleanly without spatial noise variance
    const lowHunter = getDeciduousProbability('hunter', 550, 120, -80);
    const highHunter = getDeciduousProbability('hunter', 980, 120, -80);
    expect(lowHunter).toBeGreaterThan(highHunter);
    expect(highHunter).toBeGreaterThan(0);

    // Sierra / Mammoth is pure subalpine conifer regardless of elevation
    expect(getDeciduousProbability('mammoth', 2500, 120, -80)).toBe(0);
    expect(getDeciduousProbability('mammoth', 3200, -200, 300)).toBe(0);

    expect(getResortDeciduousMix('hunter')).toBeGreaterThan(0.4);
    expect(getResortDeciduousMix('mammoth')).toBe(0);
  });

  it('assigns mixed deciduous and conifer species on Northeast resorts and pure conifers on Sierra resorts', () => {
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
    const elevationsM = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      const ele = 550 + (r / (rows - 1)) * 200; // 550 m -> 750 m slope
      for (let c = 0; c < cols; c++) {
        elevationsM[r * cols + c] = ele;
      }
    }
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
      minEleM: 550,
      maxEleM: 750
    };

    const size = 64;
    const splatData = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      splatData[i * 4 + 2] = 220; // dense forest across entire grid
    }

    const hunterForest = generateChunkedTreePlacements({
      grid,
      splatData,
      splatSize: size,
      pistes: [],
      tracks: [],
      resortId: 'hunter'
    });
    const hunterTrees = hunterForest.chunks.flatMap((c) => c.trees);
    expect(hunterTrees.length).toBeGreaterThan(50);
    const hunterDeciduous = hunterTrees.filter((t) => t.species === 'deciduous').length;
    const hunterConifer = hunterTrees.filter((t) => t.species === 'conifer').length;
    expect(hunterDeciduous).toBeGreaterThan(10);
    expect(hunterConifer).toBeGreaterThan(10);
    expect(hunterDeciduous + hunterConifer).toBe(hunterTrees.length);

    const mammothForest = generateChunkedTreePlacements({
      grid,
      splatData,
      splatSize: size,
      pistes: [],
      tracks: [],
      resortId: 'mammoth'
    });
    const mammothTrees = mammothForest.chunks.flatMap((c) => c.trees);
    expect(mammothTrees.length).toBeGreaterThan(50);
    expect(mammothTrees.every((t) => t.species === 'conifer')).toBe(true);
  });

  it('infills dense full-height canopy trees inside flat CHM forest plateaus while keeping cleared runs empty', () => {
    const origin = createGeoOrigin(
      [
        [42.195, -74.23],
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
      elevationsM: new Float32Array(cols * rows).fill(650),
      minEleM: 650,
      maxEleM: 650
    };

    const [latSW, lonSW] = localXZToLatLon(origin, minX, maxZ);
    const [latNE, lonNE] = localXZToLatLon(origin, maxX, minZ);
    const [cMinX, cMinY] = latLonToMercator(latSW, lonSW);
    const [cMaxX, cMaxY] = latLonToMercator(latNE, lonNE);

    const size = 128;
    const splatData = new Uint8Array(size * size * 4);
    const chmData = new Uint8ClampedArray(size * size * 4);
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const x = minX + (px / (size - 1)) * 800;
        const idx = (py * size + px) * 4;
        const clearedRun = Math.abs(x) < 55;
        splatData[idx + 2] = clearedRun ? 0 : 235;
        if (!clearedRun) {
          chmData[idx] = 64; // 16 m closed canopy height
          chmData[idx + 1] = 235; // ~92% cover
          chmData[idx + 2] = 0; // zero isolated local peaks -> tests Pass 2 plateau infill specifically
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
      resortId: 'mammoth',
      canopyMap: chm
    });

    const trees = res.chunks.flatMap((c) => c.trees);
    expect(trees.length).toBeGreaterThan(800);
    // Majority of infill includes co-dominant tall trees (>= 1.0 scale, not just tiny saplings)
    const tallCount = trees.filter((t) => t.scale >= 1.0).length;
    expect(tallCount).toBeGreaterThan(trees.length * 0.45);
    // Cleared central ski run stays tree-free
    const runIntrusions = trees.filter((t) => Math.abs(t.x) < 48).length;
    expect(runIntrusions).toBe(0);
  });

  it('scales forest density strictly from standard to extreme across large 10km domains via fast cell skipping', () => {
    expect(ALPINE_FOREST_DENSITY_PRESETS.standard.chmCaps[0]).toBeLessThan(
      ALPINE_FOREST_DENSITY_PRESETS.dense.chmCaps[0]
    );
    expect(ALPINE_FOREST_DENSITY_PRESETS.dense.chmCaps[0]).toBeLessThan(
      ALPINE_FOREST_DENSITY_PRESETS.ultra.chmCaps[0]
    );
    expect(ALPINE_FOREST_DENSITY_PRESETS.ultra.chmCaps[0]).toBeLessThan(
      ALPINE_FOREST_DENSITY_PRESETS.extreme.chmCaps[0]
    );

    const origin = createGeoOrigin(
      [
        [50.04, -123.02],
        [50.13, -122.88]
      ],
      100
    );
    const cols = 33;
    const rows = 33;
    const minX = -5000;
    const maxX = 5000;
    const minZ = -5000;
    const maxZ = 5000;
    const grid: DemGrid = {
      origin,
      minX,
      maxX,
      minZ,
      maxZ,
      widthM: 10000,
      depthM: 10000,
      cols,
      rows,
      elevationsM: new Float32Array(cols * rows).fill(900),
      minEleM: 900,
      maxEleM: 900
    };

    const size = 128;
    const splatData = new Uint8Array(size * size * 4);
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const x = minX + (px / (size - 1)) * 10000;
        const idx = (py * size + px) * 4;
        splatData[idx + 2] = Math.abs(x) < 120 ? 0 : 230;
      }
    }

    const pStart = localXZToLatLon(origin, 0, -2500);
    const pEnd = localXZToLatLon(origin, 0, 2500);
    const piste: ResortPisteWay = {
      name: 'Central Downhill',
      difficulty: 'blue',
      isGlade: false,
      isArea: false,
      bounds: [
        [Math.min(pStart[0], pEnd[0]), Math.min(pStart[1], pEnd[1])],
        [Math.max(pStart[0], pEnd[0]), Math.max(pStart[1], pEnd[1])]
      ],
      coords: [pStart, pEnd]
    };

    const run = (density: 'standard' | 'dense' | 'ultra' | 'extreme') =>
      generateChunkedTreePlacements({
        grid,
        splatData,
        splatSize: size,
        pistes: [piste],
        tracks: [],
        resortId: 'whistler',
        density
      });

    const std = run('standard');
    const dense = run('dense');
    const ultra = run('ultra');
    const extreme = run('extreme');

    expect(std.totalTrees).toBeLessThan(dense.totalTrees);
    expect(dense.totalTrees).toBeLessThan(ultra.totalTrees);
    expect(ultra.totalTrees).toBeLessThan(extreme.totalTrees);
    // Cleared central trail corridor stays tree-free even at extreme density
    const intrusions = extreme.chunks
      .flatMap((c) => c.trees)
      .filter((t) => Math.abs(t.x) < 85 && Math.abs(t.z) < 2400).length;
    expect(intrusions).toBe(0);
  });

  it('scales alpine fog density monotonically across Off, Light, Med, and Heavy presets', () => {
    const base = ALPINE_LIGHTING_PRESETS.tactical.fogDensity;
    const off = computeAlpineFogDensity(base, 'off');
    const light = computeAlpineFogDensity(base, 'light');
    const medium = computeAlpineFogDensity(base, 'medium');
    const heavy = computeAlpineFogDensity(base, 'heavy');

    expect(off).toBe(0);
    expect(light).toBeGreaterThan(0);
    expect(light).toBeLessThanOrEqual(base * 0.4);
    expect(light).toBeLessThan(medium);
    expect(medium).toBeLessThan(heavy);
    expect(heavy).toBe(base);
  });
});
