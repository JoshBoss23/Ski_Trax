import * as THREE from 'three';
import {
  ColorMode,
  FogLevel,
  ResortInfraData,
  ResortLiftWay,
  ResortPisteWay,
  SkiRunDifficulty,
  SkiRunSegment,
  SkiTrackDataset,
  UnitSystem
} from '../types/gpx';
import { formatAltitude, getPointColor } from './resorts';
import {
  DemGrid,
  TreeChunk,
  TreePlacement,
  latLonToLocalXZ,
  mulberry32,
  sampleElevation
} from './alpineTerrain';

export type AlpineLightingPresetId = 'tactical' | 'tac-gold';

export interface AlpineLightingConfig {
  id: AlpineLightingPresetId;
  label: string;
  skyZenith: THREE.Color;
  skyHorizon: THREE.Color;
  fogColor: THREE.Color;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  ambientColor: THREE.Color;
  shadowTint: THREE.Color;
  treeDark: THREE.Color;
  treeSnow: THREE.Color;
  fogDensity: number;
  shadowStretch: number;
  sparkle: number;
}

export const ALPINE_LIGHTING_PRESETS: Record<AlpineLightingPresetId, AlpineLightingConfig> = {
  tactical: {
    id: 'tactical',
    label: 'Tactical',
    skyZenith: new THREE.Color(0.18, 0.36, 0.58),
    skyHorizon: new THREE.Color(0.74, 0.83, 0.91),
    fogColor: new THREE.Color(0.69, 0.79, 0.88),
    sunDir: new THREE.Vector3(0.78, 0.31, -0.54).normalize(),
    sunColor: new THREE.Color(1.08, 1.06, 1.02),
    ambientColor: new THREE.Color(0.25, 0.35, 0.49),
    shadowTint: new THREE.Color(0.19, 0.30, 0.48),
    treeDark: new THREE.Color(0.04, 0.14, 0.10),
    treeSnow: new THREE.Color(0.90, 0.94, 0.99),
    fogDensity: 0.00028,
    shadowStretch: 1.45,
    sparkle: 0.55
  },
  'tac-gold': {
    id: 'tac-gold',
    label: 'Tac-Gold',
    skyZenith: new THREE.Color(0.11, 0.16, 0.36),
    skyHorizon: new THREE.Color(0.97, 0.62, 0.41),
    fogColor: new THREE.Color(0.76, 0.56, 0.58),
    sunDir: new THREE.Vector3(0.80, 0.22, -0.56).normalize(),
    sunColor: new THREE.Color(1.28, 0.78, 0.48),
    ambientColor: new THREE.Color(0.24, 0.27, 0.48),
    shadowTint: new THREE.Color(0.18, 0.24, 0.48),
    treeDark: new THREE.Color(0.04, 0.11, 0.09),
    treeSnow: new THREE.Color(0.96, 0.84, 0.76),
    fogDensity: 0.00028,
    shadowStretch: 1.85,
    sparkle: 1.1
  }
};

export const ALPINE_FOG_PRESETS: Record<
  FogLevel,
  { label: string; shortLabel: string; densityScale: number }
> = {
  off: { label: 'No Fog (Bluebird)', shortLabel: 'Off', densityScale: 0 },
  light: { label: 'Light Alpine Haze', shortLabel: 'Light', densityScale: 0.35 },
  medium: { label: 'Moderate Haze', shortLabel: 'Med', densityScale: 0.65 },
  heavy: { label: 'Heavy Mountain Mist', shortLabel: 'Heavy', densityScale: 1.0 }
};

export function computeAlpineFogDensity(baseDensity: number, fogLevel: FogLevel): number {
  return baseDensity * ALPINE_FOG_PRESETS[fogLevel].densityScale;
}

const ACES_GLSL = `
  vec3 acesToneMap(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }
`;

const SHADOW_BIAS_MATRIX = new THREE.Matrix4().set(
  0.5, 0, 0, 0.5,
  0, 0.5, 0, 0.5,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1
);

export interface AlpineShadowSystem {
  renderTarget: THREE.WebGLRenderTarget;
  depthTexture: THREE.DepthTexture;
  camera: THREE.OrthographicCamera;
  matrix: THREE.Matrix4;
  size: number;
  update: (focusWorldPos: THREE.Vector3, sunDir: THREE.Vector3) => void;
  dispose: () => void;
}

export function createAlpineShadowSystem(size = 2048): AlpineShadowSystem {
  const depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
  depthTexture.format = THREE.DepthFormat;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;
  depthTexture.compareFunction = null;

  const renderTarget = new THREE.WebGLRenderTarget(size, size, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: true,
    depthTexture
  });

  const halfSpan = 125;
  const camera = new THREE.OrthographicCamera(-halfSpan, halfSpan, halfSpan, -halfSpan, 10, 950);
  const matrix = new THREE.Matrix4();
  const tmpCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 100);
  const tmpFocus = new THREE.Vector3();

  const update = (focusWorldPos: THREE.Vector3, sunDir: THREE.Vector3) => {
    // Snap shadow frustum to texel increments in light space to prevent shadow shimmer
    tmpCam.position.copy(sunDir).multiplyScalar(420);
    tmpCam.lookAt(0, 0, 0);
    tmpCam.updateMatrixWorld();

    tmpFocus.copy(focusWorldPos).applyMatrix4(tmpCam.matrixWorldInverse);
    const texelSize = (halfSpan * 2) / size;
    tmpFocus.x = Math.round(tmpFocus.x / texelSize) * texelSize;
    tmpFocus.y = Math.round(tmpFocus.y / texelSize) * texelSize;
    tmpFocus.applyMatrix4(tmpCam.matrixWorld);

    camera.position.copy(tmpFocus).addScaledVector(sunDir, 420);
    camera.lookAt(tmpFocus);
    camera.updateMatrixWorld();

    matrix
      .copy(SHADOW_BIAS_MATRIX)
      .multiply(camera.projectionMatrix)
      .multiply(camera.matrixWorldInverse);
  };

  const dispose = () => {
    depthTexture.dispose();
    renderTarget.dispose();
  };

  return { renderTarget, depthTexture, camera, matrix, size, update, dispose };
}

export function createSkyDome(preset: AlpineLightingConfig): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
} {
  const geo = new THREE.SphereGeometry(14000, 32, 20);
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSkyZenith: { value: preset.skyZenith.clone() },
      uSkyHorizon: { value: preset.skyHorizon.clone() },
      uFogColor: { value: preset.fogColor.clone() },
      uSunDir: { value: preset.sunDir.clone() },
      uSunColor: { value: preset.sunColor.clone() }
    },
    vertexShader: `
      out vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      in vec3 vDir;
      out vec4 outColor;

      uniform vec3 uSkyZenith;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.17);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        vec3 rd = normalize(vDir);
        vec3 sunD = normalize(uSunDir);
        float elev = clamp(rd.y + 0.06, 0.0, 1.0);
        vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(max(elev, 1e-4), 0.58));

        float sunDot = max(dot(rd, sunD), 0.0);
        sky += uSunColor * pow(max(sunDot, 1e-4), 14.0) * 0.25;
        sky += uSunColor * pow(max(sunDot, 1e-4), 260.0) * 0.90;

        // High-altitude wind-stretched cirrus cloud wisps
        if (rd.y > 0.03) {
          vec2 cloudUv = rd.xz / max(rd.y + 0.14, 0.14) * 1.15;
          vec2 stretchUv = vec2(cloudUv.x * 1.0, cloudUv.y * 2.6);
          float c1 = noise2(stretchUv);
          float c2 = noise2(stretchUv * 2.35 + vec2(3.7, -1.9));
          float cloudVal = c1 * 0.65 + c2 * 0.35;
          float cloudAmt = smoothstep(0.52, 0.86, cloudVal) * smoothstep(0.03, 0.24, rd.y);
          vec3 cloudCol = mix(uSkyHorizon * 1.05, uSunColor * 1.08, 0.45 + 0.45 * sunDot);
          sky = mix(sky, cloudCol, cloudAmt * 0.42);
        }

        float horizonFade = smoothstep(0.06, -0.14, rd.y);
        sky = mix(sky, uFogColor, horizonFade);
        outColor = vec4(sky, 1.0);
      }
    `
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, material: mat };
}

export function createTerrainMesh(options: {
  grid: DemGrid;
  splatData: Uint8Array;
  splatSize: number;
  preset: AlpineLightingConfig;
  exaggeration: number;
  deciduousMix?: number;
  shadowSystem?: AlpineShadowSystem;
}): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  splatTexture: THREE.DataTexture;
} {
  const {
    grid,
    splatData,
    splatSize,
    preset,
    exaggeration,
    deciduousMix = 0,
    shadowSystem
  } = options;
  const { cols, rows, minX, minZ, widthM, depthM, elevationsM, minEleM } = grid;

  const vertCount = cols * rows;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const eleAttr = new Float32Array(vertCount);

  const cellW = widthM / (cols - 1);
  const cellD = depthM / (rows - 1);

  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    const z = minZ + v * depthM;
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const x = minX + u * widthM;
      const idx = r * cols + c;
      const eleM = elevationsM[idx];

      positions[idx * 3 + 0] = x;
      positions[idx * 3 + 1] = eleM - minEleM;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2 + 0] = u;
      uvs[idx * 2 + 1] = v;
      eleAttr[idx] = eleM;

      const cL = Math.max(0, c - 1);
      const cR = Math.min(cols - 1, c + 1);
      const rD = Math.max(0, r - 1);
      const rU = Math.min(rows - 1, r + 1);
      const hL = elevationsM[r * cols + cL];
      const hR = elevationsM[r * cols + cR];
      const hD = elevationsM[rD * cols + c];
      const hU = elevationsM[rU * cols + c];
      const nx = (hL - hR) / ((cR - cL) * cellW || 1);
      const nz = (hD - hU) / ((rU - rD) * cellD || 1);
      const ny = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      normals[idx * 3 + 0] = nx / len;
      normals[idx * 3 + 1] = ny / len;
      normals[idx * 3 + 2] = nz / len;
    }
  }

  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let ptr = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      // +X right, +Z south -> CCW upward (+Y) is (a, d, b), (b, d, e)
      indices[ptr++] = a;
      indices[ptr++] = d;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = d;
      indices[ptr++] = e;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aEleM', new THREE.BufferAttribute(eleAttr, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));

  const splatTexture = new THREE.DataTexture(
    splatData,
    splatSize,
    splatSize,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  splatTexture.minFilter = THREE.LinearFilter;
  splatTexture.magFilter = THREE.LinearFilter;
  splatTexture.wrapS = THREE.ClampToEdgeWrapping;
  splatTexture.wrapT = THREE.ClampToEdgeWrapping;
  splatTexture.needsUpdate = true;

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uSplatMap: { value: splatTexture },
      uDomainSize: { value: new THREE.Vector2(widthM, depthM) },
      uExaggeration: { value: exaggeration },
      uSunDir: { value: preset.sunDir.clone() },
      uSunColor: { value: preset.sunColor.clone() },
      uAmbientColor: { value: preset.ambientColor.clone() },
      uShadowTint: { value: preset.shadowTint.clone() },
      uFogColor: { value: preset.fogColor.clone() },
      uFogDensity: { value: preset.fogDensity },
      uShadowStretch: { value: preset.shadowStretch },
      uSparkle: { value: preset.sparkle },
      uDeciduousMix: { value: deciduousMix },
      uShadowMap: { value: shadowSystem ? shadowSystem.depthTexture : null },
      uShadowMatrix: { value: shadowSystem ? shadowSystem.matrix : new THREE.Matrix4() },
      uHasShadowMap: { value: shadowSystem ? 1.0 : 0.0 },
      uShadowTexel: { value: shadowSystem ? 1.0 / shadowSystem.size : 1.0 / 2048.0 }
    },
    vertexShader: `
      in float aEleM;
      uniform float uExaggeration;
      uniform mat4 uShadowMatrix;

      out vec3 vWorldPos;
      out vec3 vWorldNormal;
      out vec2 vUv;
      out float vEleM;
      out vec4 vShadowCoord;

      void main() {
        vec3 disp = vec3(position.x, position.y * uExaggeration, position.z);
        vec3 exNorm = normalize(vec3(normal.x * uExaggeration, normal.y, normal.z * uExaggeration));
        vec4 worldPos = modelMatrix * vec4(disp, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * exNorm);
        vUv = uv;
        vEleM = aEleM;
        vShadowCoord = uShadowMatrix * worldPos;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      ${ACES_GLSL}
      in vec3 vWorldPos;
      in vec3 vWorldNormal;
      in vec2 vUv;
      in float vEleM;
      in vec4 vShadowCoord;

      out vec4 outColor;

      uniform sampler2D uSplatMap;
      uniform sampler2D uShadowMap;
      uniform vec2 uDomainSize;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uAmbientColor;
      uniform vec3 uShadowTint;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uShadowStretch;
      uniform float uSparkle;
      uniform float uDeciduousMix;
      uniform float uHasShadowMap;
      uniform float uShadowTexel;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float sampleHardwareShadow(vec4 sc, vec3 N, vec3 L, out float frustumWeight) {
        frustumWeight = 0.0;
        if (uHasShadowMap < 0.5) return 1.0;
        vec3 proj = sc.xyz / max(sc.w, 1e-5);
        if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 1.0) {
          return 1.0;
        }
        float bias = max(0.00045, 0.0020 * (1.0 - max(dot(N, L), 0.0)));
        float shadow = 0.0;
        for (int oy = -1; oy <= 1; oy++) {
          for (int ox = -1; ox <= 1; ox++) {
            float d = texture(uShadowMap, proj.xy + vec2(float(ox), float(oy)) * uShadowTexel).r;
            shadow += (proj.z - bias > d) ? 0.0 : 1.0;
          }
        }
        shadow /= 9.0;
        float edgeDist = max(abs(proj.x - 0.5), abs(proj.y - 0.5)) * 2.0;
        frustumWeight = 1.0 - smoothstep(0.78, 0.98, edgeDist);
        return mix(1.0, shadow, frustumWeight);
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float dist = length(cameraPosition - vWorldPos);

        vec4 splat = texture(uSplatMap, vUv);
        float pisteMask = splat.r;
        float roughOrGlade = splat.g;
        float canopyHere = splat.b;
        float theta = splat.a * 3.14159265;

        float isGlade = smoothstep(0.75, 0.90, roughOrGlade);
        float isMogul = smoothstep(0.32, 0.56, roughOrGlade) * (1.0 - isGlade);
        float groomedMask = pisteMask * (1.0 - isMogul * 0.65) * (1.0 - isGlade);

        // Trail tangent & perpendicular in XZ
        vec2 trailDir = vec2(cos(theta), sin(theta));
        vec2 trailPerp = vec2(-trailDir.y, trailDir.x);
        float latU = dot(vWorldPos.xz, trailPerp);

        // Groomed corduroy micro-normals with grazing-angle anti-aliasing
        float grazeFade = smoothstep(0.08, 0.32, abs(dot(N, V)));
        float cordFade = (1.0 - smoothstep(35.0, 210.0, dist)) * grazeFade;
        float cordPhase = latU * 14.0 + 0.35 * sin(dot(vWorldPos.xz, trailDir) * 0.25);
        float cordWave = sin(cordPhase);
        float cordDeriv = cos(cordPhase) * 0.26 * groomedMask * cordFade;

        // Mogul & off-piste wind-sculpted bump normals
        float bumpAmp = mix(0.24, 0.42, isMogul) * (1.0 - groomedMask * 0.72);
        float bumpX = (noise2(vWorldPos.xz * 0.24) - 0.5) * bumpAmp;
        float bumpZ = (noise2(vWorldPos.xz * 0.24 + vec2(5.7, 2.3)) - 0.5) * bumpAmp;

        // Close-range snow sastrugi / wind-drift micro-relief (0..95 m)
        float closeFade = (1.0 - smoothstep(25.0, 95.0, dist)) * grazeFade;
        float sastrugiAmp = mix(0.16, 0.04, groomedMask) * closeFade;
        float sastrugiX = (noise2(vec2(vWorldPos.x * 1.15, vWorldPos.z * 0.42)) - 0.5) * sastrugiAmp;
        float sastrugiZ = (noise2(vec2(vWorldPos.x * 0.42 + 7.1, vWorldPos.z * 1.15 + 3.4)) - 0.5) * sastrugiAmp;

        // Fine fractal terrain detail on ridges
        float fineX = (noise2(vWorldPos.xz * 0.055) - 0.5) * 0.14;
        float fineZ = (noise2(vWorldPos.xz * 0.055 + vec2(11.3, 4.1)) - 0.5) * 0.14;

        vec3 microN = normalize(N + vec3(
          trailPerp.x * cordDeriv + bumpX + sastrugiX + fineX,
          0.0,
          trailPerp.y * cordDeriv + bumpZ + sastrugiZ + fineZ
        ));

        // Exposed granite/volcanic cliff strata & windblown snow ledges on steep faces
        float rockMask = smoothstep(0.77, 0.58, N.y);
        float strata = noise2(vec2(vWorldPos.x * 0.16, vEleM * 0.35 + vWorldPos.z * 0.08));
        float crag = noise2(vWorldPos.xz * 0.45 + vec2(0.0, vEleM * 0.55));
        vec3 baseRock = mix(vec3(0.14, 0.16, 0.21), vec3(0.42, 0.41, 0.44), strata);
        baseRock *= mix(0.68, 1.10, crag);
        float ledgeSnow = smoothstep(0.62, 0.82, crag) * smoothstep(0.50, 0.72, N.y);
        vec3 rockCol = mix(baseRock, vec3(0.88, 0.92, 0.97), ledgeSnow * 0.75);

        // Snow albedo (groomed corduroy vs choppy off-piste)
        float snowGrain = noise2(vWorldPos.xz * 0.65);
        vec3 groomedCol = mix(vec3(0.86, 0.91, 0.97), vec3(0.97, 0.99, 1.00), 0.5 + 0.5 * cordWave * cordFade);
        vec3 offPisteCol = mix(vec3(0.83, 0.88, 0.95), vec3(0.94, 0.97, 1.00), snowGrain);
        vec3 snowCol = mix(offPisteCol, groomedCol, groomedMask);
        vec3 albedo = mix(snowCol, rockCol, rockMask);

        // Distant forest canopy ground fill so far mountain flanks read densely wooded
        float distForestBlend = smoothstep(65.0, 300.0, dist);
        float canopyMottle = mix(noise2(vWorldPos.xz * 0.12), noise2(vWorldPos.xz * 0.26), 0.55);
        vec3 baseForestCol = mix(
          vec3(0.07, 0.16, 0.12),
          vec3(0.24, 0.21, 0.20),
          uDeciduousMix * (0.65 + 0.35 * canopyMottle)
        );
        vec3 distantForestCol = mix(baseForestCol, vec3(0.56, 0.66, 0.75), canopyMottle * 0.45);
        albedo = mix(
          albedo,
          distantForestCol,
          smoothstep(0.20, 0.74, canopyHere) * distForestBlend * 0.82 * (1.0 - rockMask)
        );

        // Canopy-driven tree-line cast shadows across runs (outer zone)
        float splatShadow = 1.0;
        float rayReach = 34.0 * uShadowStretch;
        for (int i = 1; i <= 3; i++) {
          float t = float(i) * (rayReach / 3.0);
          vec2 sampleXZ = vWorldPos.xz + L.xz * t;
          vec2 sampleUv = vUv + (L.xz * t) / uDomainSize;
          if (sampleUv.x >= 0.0 && sampleUv.x <= 1.0 && sampleUv.y >= 0.0 && sampleUv.y <= 1.0) {
            float cSample = texture(uSplatMap, sampleUv).b;
            float spire = smoothstep(0.22, 0.68, cSample) * (0.55 + 0.45 * noise2(sampleXZ * 0.22));
            splatShadow = min(splatShadow, 1.0 - spire * 0.72);
          }
        }

        // Hardware 3x3 PCF shadow map inside the 250 m rider/camera bubble
        float frustumWeight = 0.0;
        float hwShadow = sampleHardwareShadow(vShadowCoord, N, L, frustumWeight);
        float shadowFactor = min(hwShadow, mix(splatShadow, 1.0, frustumWeight * 0.55));

        // Forest floor ambient occlusion
        float forestAO = 1.0 - 0.46 * smoothstep(0.22, 0.80, canopyHere) * (1.0 - rockMask);

        float NdotL = dot(microN, L);
        float wrapDiff = clamp((NdotL + 0.22) / 1.22, 0.0, 1.0);
        float lit = wrapDiff * shadowFactor;

        vec3 directLight = uSunColor * lit;
        vec3 skyFill = mix(uShadowTint, uAmbientColor, 0.5 + 0.5 * microN.y) * forestAO;
        vec3 color = albedo * (directLight + skyFill * 0.84);

        // Sunlit snow crystal micro-sparkle
        if (uSparkle > 0.05 && rockMask < 0.45) {
          vec3 H = normalize(L + V);
          float glints = hash21(floor(vWorldPos.xz * 5.5));
          float viewSpark = pow(max(dot(microN, H), 1e-4), 18.0);
          float sparkleMask = step(0.96, glints) * lit * viewSpark * (1.0 - smoothstep(18.0, 95.0, dist));
          color += uSunColor * sparkleMask * 1.40 * uSparkle;
        }

        // Tactical topographic elevation contour lines (true world meters)
        float cMinor = abs(fract(vEleM / 10.0) - 0.5);
        float cMajor = abs(fract(vEleM / 50.0) - 0.5);
        float lineMin = 1.0 - smoothstep(0.0, 0.028, cMinor);
        float lineMaj = 1.0 - smoothstep(0.0, 0.048, cMajor);
        float cFade = 1.0 - smoothstep(120.0, 1600.0, dist);
        vec3 contourCol = vec3(0.14, 0.34, 0.56);
        color = mix(color, contourCol, (lineMin * 0.20 + lineMaj * 0.40) * cFade);

        // ACES filmic tone mapping
        color = acesToneMap(color * 0.95);

        // Exponential distance haze matching sky dome
        float fogAmt = uFogDensity > 0.0 ? 1.0 - exp(-pow(max(dist * uFogDensity, 1e-4), 1.38)) : 0.0;
        color = mix(color, uFogColor, clamp(fogAmt, 0.0, 1.0));

        outColor = vec4(color, 1.0);
      }
    `
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, material: mat, splatTexture };
}

function createPineBoughTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const rand = mulberry32(7331);

  // Shaded dense interior foliage bed along the bough spine so closeups read thick and lush
  const coreGrad = ctx.createLinearGradient(0, size - 16, 0, 20);
  coreGrad.addColorStop(0, 'rgba(13, 41, 27, 0.92)');
  coreGrad.addColorStop(0.65, 'rgba(18, 54, 35, 0.88)');
  coreGrad.addColorStop(1, 'rgba(26, 72, 46, 0.72)');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, 22);
  ctx.quadraticCurveTo(size * 0.86, size * 0.44, size * 0.82, size - 24);
  ctx.lineTo(size * 0.5, size - 14);
  ctx.lineTo(size * 0.18, size - 24);
  ctx.quadraticCurveTo(size * 0.14, size * 0.44, size * 0.5, 22);
  ctx.closePath();
  ctx.fill();

  // Central woody bough stem (v=0 is bottom y=496, v=1 is tip y=20)
  ctx.strokeStyle = '#3a281a';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size - 14);
  ctx.lineTo(size * 0.5, 22);
  ctx.stroke();

  // Layered spruce sub-twigs & individual feathery needles
  const rows = 44;
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1); // 0 = base, 1 = tip
    const cy = size - 24 - t * (size - 48);
    const span = (1 - t * 0.84) * (size * 0.44) * (0.76 + 0.36 * Math.sin(t * 7.5 + 0.5));

    for (const side of [-1, 1]) {
      const ang = side * (0.48 + 0.34 * (1 - t) + (rand() - 0.5) * 0.16);
      const ex = size * 0.5 + Math.sin(ang) * span;
      const ey = cy - Math.cos(ang) * span * 0.65;

      // Sub-twig
      ctx.strokeStyle = rand() > 0.4 ? '#153a26' : '#1b472f';
      ctx.lineWidth = 3.2 - t * 1.4;
      ctx.beginPath();
      ctx.moveTo(size * 0.5, cy);
      ctx.quadraticCurveTo(
        (size * 0.5 + ex) * 0.5,
        (cy + ey) * 0.5 + 6,
        ex,
        ey
      );
      ctx.stroke();

      // Fine radiating pine needles along sub-twig
      const nCount = Math.max(8, Math.round(18 * (1 - t * 0.55)));
      for (let k = 0; k < nCount; k++) {
        const u = k / nCount;
        const bx = size * 0.5 + (ex - size * 0.5) * u;
        const by = cy + (ey - cy) * u;
        const nLen = (16 + rand() * 14) * (1 - t * 0.45);
        for (const ns of [-1, 1]) {
          const na = ang + ns * (0.45 + rand() * 0.35);
          ctx.strokeStyle =
            rand() > 0.6
              ? '#215638'
              : rand() > 0.3
              ? '#163c27'
              : '#0e291b';
          ctx.lineWidth = 1.9;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.sin(na) * nLen, by - Math.cos(na) * nLen * 0.85);
          ctx.stroke();
        }
      }
    }
  }

  // Snow clumps clinging to upper/mid needle clusters (bright white-blue marker for shader)
  for (let i = 0; i < 65; i++) {
    const t = 0.08 + rand() * 0.84;
    const cy = size - 24 - t * (size - 48);
    const maxW = (1 - t * 0.84) * (size * 0.34);
    const cx = size * 0.5 + (rand() - 0.5) * 2 * maxW * 0.72;
    const rx = (10 + rand() * 16) * (1 - t * 0.5);
    const ry = (6 + rand() * 9) * (1 - t * 0.4);
    ctx.fillStyle = `rgba(244, 249, 255, ${(0.55 + rand() * 0.38).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy - 2, rx, ry, (rand() - 0.5) * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

interface ConiferCrownConfig {
  offsetX: number;
  offsetZ: number;
  scaleW: number;
  scaleH: number;
  coreTiers: number;
  frondTiers: number[];
  baseLen: number;
  yStart: number;
}

function appendConiferCrownGeometry(
  pos: number[],
  norm: number[],
  uvs: number[],
  meta: number[],
  idx: number[],
  cfg: ConiferCrownConfig,
  maxH: number
) {
  const { offsetX, offsetZ, scaleW, scaleH, coreTiers, frondTiers, baseLen, yStart } = cfg;
  const H = maxH * scaleH;

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    nA: [number, number, number],
    nB: [number, number, number],
    nC: [number, number, number],
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    partVal: number,
    rA: number,
    rB: number,
    rC: number
  ) => {
    const base = pos.length / 3;
    const pts = [a, b, c];
    const ns = [nA, nB, nC];
    const uvsArr = [uvA, uvB, uvC];
    const rads = [rA, rB, rC];
    for (let k = 0; k < 3; k++) {
      const p = pts[k];
      pos.push(p[0], p[1], p[2]);
      norm.push(ns[k][0], ns[k][1], ns[k][2]);
      uvs.push(uvsArr[k][0], uvsArr[k][1]);
      meta.push(partVal, rads[k], Math.min(1, Math.max(0, p[1] / maxH)));
    }
    idx.push(base, base + 1, base + 2);
  };

  // Tapered 6-sided trunk anchored to crown offset
  const trunkRings = [
    { y: 0.0, r: 0.34 * scaleW },
    { y: 1.4 * scaleH, r: 0.23 * scaleW },
    { y: 4.8 * scaleH, r: 0.13 * scaleW },
    { y: 8.6 * scaleH, r: 0.04 * scaleW }
  ];
  const tSegs = 6;
  for (let ri = 0; ri < trunkRings.length - 1; ri++) {
    const r0 = trunkRings[ri];
    const r1 = trunkRings[ri + 1];
    for (let s = 0; s < tSegs; s++) {
      const a0 = (s / tSegs) * Math.PI * 2;
      const a1 = ((s + 1) / tSegs) * Math.PI * 2;
      const n0: [number, number, number] = [Math.cos(a0), 0.12, Math.sin(a0)];
      const n1: [number, number, number] = [Math.cos(a1), 0.12, Math.sin(a1)];
      const p00: [number, number, number] = [offsetX + Math.cos(a0) * r0.r, r0.y, offsetZ + Math.sin(a0) * r0.r];
      const p10: [number, number, number] = [offsetX + Math.cos(a1) * r0.r, r0.y, offsetZ + Math.sin(a1) * r0.r];
      const p01: [number, number, number] = [offsetX + Math.cos(a0) * r1.r, r1.y, offsetZ + Math.sin(a0) * r1.r];
      const p11: [number, number, number] = [offsetX + Math.cos(a1) * r1.r, r1.y, offsetZ + Math.sin(a1) * r1.r];
      pushTri(p00, p01, p10, n0, n0, n1, [0.5, 0.1], [0.5, 0.2], [0.5, 0.1], 0, 0, 0, 0);
      pushTri(p10, p01, p11, n1, n0, n1, [0.5, 0.1], [0.5, 0.2], [0.5, 0.2], 0, 0, 0, 0);
    }
  }

  // Sculpted 3D inner evergreen skirts (part = 1.0: solid needle grain + upper snow mass)
  const coneSegs = 6;
  for (let tier = 0; tier < coreTiers; tier++) {
    const t = tier / Math.max(1, coreTiers);
    const yBot = (0.55 + t * 5.6) * scaleH;
    const yTop = Math.min(H, yBot + (3.65 - t * 1.1) * scaleH);
    const rBot = (2.45 * (1 - t * 0.64)) * scaleW;
    const rTop = (tier === coreTiers - 1 ? 0.08 : 0.42 * (1 - t * 0.5)) * scaleW;
    const twist = tier * 0.52;

    for (let s = 0; s < coneSegs; s++) {
      const a0 = twist + (s / coneSegs) * Math.PI * 2;
      const a1 = twist + ((s + 1) / coneSegs) * Math.PI * 2;
      const wob0 = 0.90 + 0.18 * Math.sin(tier * 2.7 + s * 2.1);
      const wob1 = 0.90 + 0.18 * Math.sin(tier * 2.7 + (s + 1) * 2.1);
      const nLen = Math.hypot(0.88, 0.47);
      const n0: [number, number, number] = [(Math.cos(a0) * 0.88) / nLen, 0.47 / nLen, (Math.sin(a0) * 0.88) / nLen];
      const n1: [number, number, number] = [(Math.cos(a1) * 0.88) / nLen, 0.47 / nLen, (Math.sin(a1) * 0.88) / nLen];

      const p00: [number, number, number] = [offsetX + Math.cos(a0) * rBot * wob0, yBot, offsetZ + Math.sin(a0) * rBot * wob0];
      const p10: [number, number, number] = [offsetX + Math.cos(a1) * rBot * wob1, yBot, offsetZ + Math.sin(a1) * rBot * wob1];
      const p01: [number, number, number] = [offsetX + Math.cos(a0) * rTop, yTop, offsetZ + Math.sin(a0) * rTop];
      const p11: [number, number, number] = [offsetX + Math.cos(a1) * rTop, yTop, offsetZ + Math.sin(a1) * rTop];

      pushTri(p00, p01, p10, n0, n0, n1, [0.2, 0.2], [0.5, 0.8], [0.8, 0.2], 1.0, 0.85, 0.45, 0.85);
      pushTri(p10, p01, p11, n1, n0, n1, [0.8, 0.2], [0.5, 0.8], [0.8, 0.8], 1.0, 0.85, 0.45, 0.45);
    }
  }

  const rotYOff = (p: [number, number, number], c: number, s: number): [number, number, number] => [
    offsetX + p[0] * c - p[2] * s,
    p[1],
    offsetZ + p[0] * s + p[2] * c
  ];

  // Staggered outer whorls of curved feathered 3D spruce/hemlock fronds (part = 2.0)
  const numTiers = frondTiers.length;
  for (let tier = 0; tier < numTiers; tier++) {
    const t = tier / Math.max(1, numTiers - 1);
    const yBase = (yStart + t * 6.95) * scaleH;
    const rTrunk = (0.24 * (1 - t) + 0.04 * t) * scaleW;
    const numFronds = frondTiers[tier];
    const tLen = (1 - t * 0.74) * baseLen * scaleW;
    const droopBase = tLen * (0.42 - 0.12 * t);

    for (let j = 0; j < numFronds; j++) {
      const yaw =
        (j / numFronds) * Math.PI * 2 +
        tier * 2.39996 +
        0.24 * Math.sin(tier * 3.1 + j * 1.7);
      const len = tLen * (0.86 + 0.26 * Math.sin(tier * 5.3 + j * 2.9));
      const w = len * 0.78;
      const droop = droopBase * (0.85 + 0.25 * Math.cos(tier * 2.1 + j * 1.9));
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);

      const pushFrondTri = (
        a: [number, number, number],
        b: [number, number, number],
        cc: [number, number, number],
        uvA: [number, number],
        uvB: [number, number],
        uvC: [number, number],
        rA: number,
        rB: number,
        rC: number
      ) => {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = cc[0] - a[0], vy = cc[1] - a[1], vz = cc[2] - a[2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const nVec: [number, number, number] = [nx / nl, ny / nl, nz / nl];
        pushTri(a, b, cc, nVec, nVec, nVec, uvA, uvB, uvC, 2.0, rA, rB, rC);
      };

      const rL0 = rotYOff([rTrunk * 0.7, yBase + 0.05, -w * 0.44], c, s);
      const rR0 = rotYOff([rTrunk * 0.7, yBase + 0.05, w * 0.44], c, s);
      const mL = rotYOff([rTrunk + len * 0.48, yBase - droop * 0.34, -w * 0.54], c, s);
      const mC = rotYOff([rTrunk + len * 0.48, yBase - droop * 0.2 + 0.14, 0], c, s);
      const mR = rotYOff([rTrunk + len * 0.48, yBase - droop * 0.34, w * 0.54], c, s);
      const tL = rotYOff([rTrunk + len, yBase - droop * 0.76, -w * 0.38], c, s);
      const tR = rotYOff([rTrunk + len, yBase - droop * 0.76, w * 0.38], c, s);

      pushFrondTri(rL0, mC, mL, [0.05, 0.02], [0.5, 0.52], [0.0, 0.52], 0.15, 0.55, 0.6);
      pushFrondTri(rL0, rR0, mC, [0.05, 0.02], [0.95, 0.02], [0.5, 0.52], 0.15, 0.15, 0.55);
      pushFrondTri(rR0, mR, mC, [0.95, 0.02], [1.0, 0.52], [0.5, 0.52], 0.15, 0.6, 0.55);
      pushFrondTri(mL, mC, tL, [0.0, 0.52], [0.5, 0.52], [0.12, 1.0], 0.6, 0.55, 1.0);
      pushFrondTri(mC, tR, tL, [0.5, 0.52], [0.88, 1.0], [0.12, 1.0], 0.55, 1.0, 1.0);
      pushFrondTri(mC, mR, tR, [0.5, 0.52], [1.0, 0.52], [0.88, 1.0], 0.55, 0.6, 1.0);
    }
  }

  // Crown spire crossed cards
  for (let sp = 0; sp < 2; sp++) {
    const ang = sp * Math.PI * 0.5 + 0.3;
    const c = Math.cos(ang);
    const sn = Math.sin(ang);
    const pBL = rotYOff([-0.58 * scaleW, 7.6 * scaleH, 0], c, sn);
    const pBR = rotYOff([0.58 * scaleW, 7.6 * scaleH, 0], c, sn);
    const pTL = rotYOff([-0.28 * scaleW, H, 0], c, sn);
    const pTR = rotYOff([0.28 * scaleW, H, 0], c, sn);
    const nSp: [number, number, number] = [-sn * 0.6, 0.72, c * 0.6];
    pushTri(pBL, pBR, pTR, nSp, nSp, nSp, [0.08, 0.05], [0.92, 0.05], [0.82, 0.98], 2.0, 0.5, 0.5, 0.9);
    pushTri(pBL, pTR, pTL, nSp, nSp, nSp, [0.08, 0.05], [0.82, 0.98], [0.18, 0.98], 2.0, 0.5, 0.9, 0.9);
  }
}

function buildFeatheryConiferGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const meta: number[] = [];
  const idx: number[] = [];

  appendConiferCrownGeometry(
    pos,
    norm,
    uvs,
    meta,
    idx,
    {
      offsetX: 0,
      offsetZ: 0,
      scaleW: 1.0,
      scaleH: 1.0,
      coreTiers: 4,
      frondTiers: [6, 5, 5, 4, 4],
      baseLen: 3.25,
      yStart: 0.65
    },
    9.2
  );

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 3));
  geo.setIndex(idx);
  return geo;
}

/**
 * High-volume twin-crown Pacific Northwest hemlock/fir archetype (~1.85x canopy footprint per instance).
 */
function buildBroadHemlockClusterGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const meta: number[] = [];
  const idx: number[] = [];

  // Broad primary crown
  appendConiferCrownGeometry(
    pos,
    norm,
    uvs,
    meta,
    idx,
    {
      offsetX: 0,
      offsetZ: 0,
      scaleW: 1.18,
      scaleH: 1.0,
      coreTiers: 4,
      frondTiers: [5, 5, 4, 4],
      baseLen: 3.55,
      yStart: 0.55
    },
    9.2
  );

  // Interlocking secondary shoulder tree packed inside the same GPU instance
  appendConiferCrownGeometry(
    pos,
    norm,
    uvs,
    meta,
    idx,
    {
      offsetX: 1.45,
      offsetZ: 0.85,
      scaleW: 0.78,
      scaleH: 0.74,
      coreTiers: 2,
      frondTiers: [4, 4, 3],
      baseLen: 3.05,
      yStart: 0.55
    },
    9.2
  );

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 3));
  geo.setIndex(idx);
  return geo;
}

function createCrossedPineTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const rand = mulberry32(9103);

  // Soft dark-spruce scalloped cone backing underneath branches so LOD 1 silhouettes stay lush & solid
  ctx.fillStyle = 'rgba(11, 34, 21, 0.86)';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, 22);
  ctx.lineTo(size * 0.82, size - 32);
  ctx.lineTo(size * 0.5, size - 22);
  ctx.lineTo(size * 0.18, size - 32);
  ctx.closePath();
  ctx.fill();

  // Dark woody trunk (flipY=true => canvas bottom y=510 is v=0 base, top y=10 is v=1 spire)
  ctx.fillStyle = '#3a2719';
  ctx.beginPath();
  ctx.moveTo(size * 0.5 - 15, size - 2);
  ctx.lineTo(size * 0.5 - 5, size * 0.45);
  ctx.lineTo(size * 0.5 + 5, size * 0.45);
  ctx.lineTo(size * 0.5 + 15, size - 2);
  ctx.closePath();
  ctx.fill();

  // 14 ragged tiers of drooping spruce boughs from lower skirt (y=482) up to narrow spire (y=16)
  const tiers = 14;
  for (let tier = 0; tier < tiers; tier++) {
    const t = tier / (tiers - 1); // 0 = base skirt, 1 = spire
    const cy = size - 30 - t * (size - 64);
    const halfSpan = (1 - t * 0.84) * (size * 0.43) * (0.88 + 0.22 * Math.sin(tier * 2.1));

    for (const side of [-1, 1]) {
      const subBranches = t < 0.7 ? 3 : 2;
      for (let b = 0; b < subBranches; b++) {
        const bFrac = b / subBranches;
        const droop = (24 + (1 - t) * 42) * (0.7 + 0.5 * bFrac);
        const span = halfSpan * (0.55 + 0.45 * (1 - bFrac * 0.45)) * (0.9 + rand() * 0.2);
        const ex = size * 0.5 + side * span;
        const ey = cy + droop * 0.65 - b * 9;

        // Branch spine
        ctx.strokeStyle = rand() > 0.4 ? '#0f2c1c' : '#163d28';
        ctx.lineWidth = Math.max(2.2, 6.5 * (1 - t * 0.65));
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(size * 0.5, cy - b * 5);
        ctx.quadraticCurveTo(size * 0.5 + side * span * 0.48, cy + droop * 0.16, ex, ey);
        ctx.stroke();

        // Radiating ragged needle plumes along branch
        const tufts = Math.max(7, Math.round(16 * (1 - t * 0.55)));
        for (let k = 0; k < tufts; k++) {
          const u = (k + 0.5) / tufts;
          const bx = size * 0.5 + (ex - size * 0.5) * u;
          const by = cy - b * 5 + (ey - (cy - b * 5)) * u + Math.sin(u * Math.PI) * droop * 0.12;
          const nLen = (13 + rand() * 14) * (1 - t * 0.42);
          for (const ns of [-1, 1]) {
            const ang = side * (1.1 + (rand() - 0.5) * 0.5) + ns * (0.45 + rand() * 0.35);
            ctx.strokeStyle =
              rand() > 0.62 ? '#215437' : rand() > 0.3 ? '#153b26' : '#0d2618';
            ctx.lineWidth = 2.6 - t * 0.9;
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + Math.sin(ang) * nLen, by + Math.abs(Math.cos(ang)) * nLen * 0.72 * ns * 0.5 + 4);
            ctx.stroke();
          }
        }
      }
    }

    // Snow clumps clinging to the upper shoulders of this bough tier
    const snowBlobs = Math.max(3, Math.round(9 * (1 - t * 0.5)));
    for (let s = 0; s < snowBlobs; s++) {
      const fx = ((s + 0.5) / snowBlobs - 0.5) * 2 * halfSpan * 0.82 + (rand() - 0.5) * 14;
      const absFx = Math.abs(fx) / Math.max(1, halfSpan);
      const sy = cy - 4 + absFx * (18 * (1 - t * 0.5)) + (rand() - 0.5) * 8;
      const rx = (9 + rand() * 15) * (1 - t * 0.45);
      const ry = (5 + rand() * 7) * (1 - t * 0.4);
      ctx.fillStyle = `rgba(244, 249, 255, ${(0.64 + rand() * 0.30).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(size * 0.5 + fx, sy, rx, ry, (fx >= 0 ? 0.18 : -0.18) + (rand() - 0.5) * 0.25, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Crown spire tip needles
  for (let i = 0; i < 14; i++) {
    const sy = 14 + i * 3.5;
    const dx = (rand() - 0.5) * (12 + i * 1.4);
    ctx.strokeStyle = rand() > 0.5 ? '#1b472f' : '#102e1d';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, sy + 12);
    ctx.lineTo(size * 0.5 + dx, sy);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(246, 250, 255, 0.88)';
  ctx.beginPath();
  ctx.ellipse(size * 0.5, 24, 7, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function appendLod1Cone(
  pos: number[],
  norm: number[],
  uvs: number[],
  meta: number[],
  idx: number[],
  offsetX: number,
  offsetZ: number,
  radius: number,
  height: number,
  maxH: number
) {
  const nLen = Math.hypot(0.88, 0.47);
  const dirs: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1]
  ];
  const tip: [number, number, number] = [offsetX, height, offsetZ];
  const nTip: [number, number, number] = [0, 1, 0];

  for (let s = 0; s < 4; s++) {
    const d0 = dirs[s];
    const d1 = dirs[(s + 1) % 4];
    const p0: [number, number, number] = [offsetX + d0[0] * radius, 0.2, offsetZ + d0[1] * radius];
    const p1: [number, number, number] = [offsetX + d1[0] * radius, 0.2, offsetZ + d1[1] * radius];
    const n0: [number, number, number] = [(d0[0] * 0.88) / nLen, 0.47 / nLen, (d0[1] * 0.88) / nLen];
    const n1: [number, number, number] = [(d1[0] * 0.88) / nLen, 0.47 / nLen, (d1[1] * 0.88) / nLen];

    const base = pos.length / 3;
    const triPts = [p0, p1, tip];
    const triNs = [n0, n1, nTip];
    const triUvs: Array<[number, number]> = [[0.2, 0.1], [0.8, 0.1], [0.5, 0.9]];
    const triRads = [0.88, 0.88, 0.45];
    for (let k = 0; k < 3; k++) {
      pos.push(triPts[k][0], triPts[k][1], triPts[k][2]);
      norm.push(triNs[k][0], triNs[k][1], triNs[k][2]);
      uvs.push(triUvs[k][0], triUvs[k][1]);
      meta.push(1.0, triRads[k], Math.min(1, Math.max(0, triPts[k][1] / maxH)));
    }
    idx.push(base, base + 1, base + 2);
  }
}

function appendLod1CrossedCards(
  pos: number[],
  norm: number[],
  uvs: number[],
  meta: number[],
  idx: number[],
  planeCount: number,
  halfW: number,
  height: number
) {
  for (let p = 0; p < planeCount; p++) {
    const ang = (p * Math.PI) / planeCount;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const nLenEdge = Math.hypot(0.78, 0.62) || 1;
    const nxL = (-ca * 0.78) / nLenEdge;
    const nzL = (-sa * 0.78) / nLenEdge;
    const nxR = (ca * 0.78) / nLenEdge;
    const nzR = (sa * 0.78) / nLenEdge;
    const nyE = 0.62 / nLenEdge;

    const base = pos.length / 3;
    const verts: Array<[number, number, number, number, number, number, number, number, number]> = [
      [-ca * halfW, 0, -sa * halfW, nxL, nyE, nzL, 0.0, 0.0, 0.95],
      [0, 0, 0, 0, 1, 0, 0.5, 0.0, 0.28],
      [ca * halfW, 0, sa * halfW, nxR, nyE, nzR, 1.0, 0.0, 0.95],
      [-ca * halfW, height, -sa * halfW, nxL, nyE, nzL, 0.0, 1.0, 0.95],
      [0, height, 0, 0, 1, 0, 0.5, 1.0, 0.28],
      [ca * halfW, height, sa * halfW, nxR, nyE, nzR, 1.0, 1.0, 0.95]
    ];

    for (const vtx of verts) {
      pos.push(vtx[0], vtx[1], vtx[2]);
      norm.push(vtx[3], vtx[4], vtx[5]);
      uvs.push(vtx[6], vtx[7]);
      meta.push(3.0, vtx[8], vtx[1] / height);
    }

    idx.push(
      base + 0, base + 1, base + 4,
      base + 0, base + 4, base + 3,
      base + 1, base + 2, base + 5,
      base + 1, base + 5, base + 4
    );
  }
}

/**
 * 16-triangle volumetric LOD 1 conifer (4-sided solid 3D snow-cone core + 2 crossed ragged cards).
 */
function buildCrossedCardConiferGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const meta: number[] = [];
  const idx: number[] = [];
  const H = 9.2;

  appendLod1Cone(pos, norm, uvs, meta, idx, 0, 0, 2.65, H, H);
  appendLod1CrossedCards(pos, norm, uvs, meta, idx, 2, 3.35, H);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 3));
  geo.setIndex(idx);
  return geo;
}

/**
 * 20-triangle volumetric LOD 1 broad twin-hemlock cluster (primary + offset shoulder 3D cones + broad card).
 */
function buildBroadLod1HemlockGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const meta: number[] = [];
  const idx: number[] = [];
  const H = 9.2;

  appendLod1Cone(pos, norm, uvs, meta, idx, 0, 0, 3.25, H, H);
  appendLod1Cone(pos, norm, uvs, meta, idx, 1.45, 0.85, 2.15, 6.9, H);
  appendLod1CrossedCards(pos, norm, uvs, meta, idx, 1, 3.9, H);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 3));
  geo.setIndex(idx);
  return geo;
}

function createWinterDeciduousTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const rand = mulberry32(5519);

  // Tapered main hardwood trunk (flipY=true => y=510 base, y=0 crown top)
  ctx.strokeStyle = '#473c34';
  ctx.lineWidth = 22;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size - 2);
  ctx.quadraticCurveTo(size * 0.48, size * 0.80, size * 0.505, size * 0.64);
  ctx.stroke();

  const drawLimb = (
    x: number,
    y: number,
    ang: number,
    len: number,
    thick: number,
    depth: number
  ) => {
    const ex = x + Math.sin(ang) * len;
    const ey = y - Math.cos(ang) * len;
    const midX = (x + ex) * 0.5 + (rand() - 0.5) * len * 0.14;
    const midY = (y + ey) * 0.5 - len * 0.04;

    ctx.strokeStyle =
      depth <= 1
        ? '#483d35'
        : depth === 2
        ? rand() > 0.45
          ? '#594e45'
          : '#3f352e'
        : rand() > 0.5
        ? '#6f665e'
        : '#544a42';
    ctx.lineWidth = Math.max(1.4, thick);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(midX, midY, ex, ey);
    ctx.stroke();

    // Subtle winter frost/snow rime clinging along upper limb edges
    if (depth <= 2) {
      ctx.strokeStyle = `rgba(244, 249, 255, ${(0.70 + rand() * 0.22).toFixed(2)})`;
      ctx.lineWidth = Math.max(1.5, thick * 0.34);
      ctx.beginPath();
      ctx.moveTo(x, y - thick * 0.26);
      ctx.quadraticCurveTo(midX, midY - thick * 0.28, ex, ey - thick * 0.22);
      ctx.stroke();
    }

    if (depth >= 4 || len < 14) return;
    const branches = depth <= 1 ? 3 : 2;
    for (let b = 0; b < branches; b++) {
      const spread =
        branches === 3
          ? (b - 1) * (0.44 + rand() * 0.16)
          : (b === 0 ? -1 : 1) * (0.34 + rand() * 0.26);
      const startFrac = 0.58 + rand() * 0.42;
      const sx = x + (ex - x) * startFrac;
      const sy = y + (ey - y) * startFrac;
      drawLimb(
        sx,
        sy,
        ang + spread + (rand() - 0.5) * 0.14,
        len * (0.64 + rand() * 0.14),
        thick * 0.62,
        depth + 1
      );
    }
  };

  // Vase-shaped spreading primary maple/birch limbs from main fork
  const primaryAngles = [-0.62, -0.22, 0.20, 0.60];
  for (let i = 0; i < primaryAngles.length; i++) {
    const forkY = size * (0.66 - (i === 1 || i === 2 ? 0.04 : 0));
    drawLimb(
      size * 0.5 + (i - 1.5) * 4,
      forkY,
      primaryAngles[i] + (rand() - 0.5) * 0.12,
      118 + rand() * 24,
      12.5,
      1
    );
  }
  // Fine secondary twigs filling lower/mid/upper crown silhouette
  for (let i = 0; i < 10; i++) {
    const ang = -0.90 + i * 0.20 + (rand() - 0.5) * 0.12;
    drawLimb(size * 0.5, size * (0.58 - (i % 3) * 0.05), ang, 88 + rand() * 26, 5.4, 2);
  }
  // Subtle frost flecks in upper twig haze so deciduous stands read fuller at distance
  for (let i = 0; i < 36; i++) {
    const a = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * size * 0.34;
    const fx = size * 0.5 + Math.cos(a) * rad * 1.15;
    const fy = size * 0.36 + Math.sin(a) * rad * 0.78;
    ctx.fillStyle = `rgba(219, 234, 254, ${(0.24 + rand() * 0.24).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(fx, fy, 1.8 + rand() * 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * LOD 0 winter hardwood tree: tapered 3D woody trunk + 3 primary limbs + 4 crossed branch-crown cards.
 */
function buildDeciduousHardwoodGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const meta: number[] = []; // part (0=bark, 4=deciduous crown card), radial01, height01
  const idx: number[] = [];
  const H = 9.2;

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    nA: [number, number, number],
    nB: [number, number, number],
    nC: [number, number, number],
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    partVal: number,
    rA: number,
    rB: number,
    rC: number
  ) => {
    const base = pos.length / 3;
    const pts = [a, b, c];
    const ns = [nA, nB, nC];
    const uvsArr = [uvA, uvB, uvC];
    const rads = [rA, rB, rC];
    for (let k = 0; k < 3; k++) {
      pos.push(pts[k][0], pts[k][1], pts[k][2]);
      norm.push(ns[k][0], ns[k][1], ns[k][2]);
      uvs.push(uvsArr[k][0], uvsArr[k][1]);
      meta.push(partVal, rads[k], Math.min(1, Math.max(0, pts[k][1] / H)));
    }
    idx.push(base, base + 1, base + 2);
  };

  // Tapered 6-sided lower woody trunk (0..4.0 m)
  const rings = [
    { y: 0.0, r: 0.36 },
    { y: 1.8, r: 0.24 },
    { y: 4.0, r: 0.12 }
  ];
  const segs = 6;
  for (let ri = 0; ri < rings.length - 1; ri++) {
    const r0 = rings[ri];
    const r1 = rings[ri + 1];
    for (let s = 0; s < segs; s++) {
      const a0 = (s / segs) * Math.PI * 2;
      const a1 = ((s + 1) / segs) * Math.PI * 2;
      const n0: [number, number, number] = [Math.cos(a0), 0.15, Math.sin(a0)];
      const n1: [number, number, number] = [Math.cos(a1), 0.15, Math.sin(a1)];
      const p00: [number, number, number] = [Math.cos(a0) * r0.r, r0.y, Math.sin(a0) * r0.r];
      const p10: [number, number, number] = [Math.cos(a1) * r0.r, r0.y, Math.sin(a1) * r0.r];
      const p01: [number, number, number] = [Math.cos(a0) * r1.r, r1.y, Math.sin(a0) * r1.r];
      const p11: [number, number, number] = [Math.cos(a1) * r1.r, r1.y, Math.sin(a1) * r1.r];
      pushTri(p00, p01, p10, n0, n0, n1, [0.5, 0.1], [0.5, 0.25], [0.5, 0.1], 0, 0, 0, 0);
      pushTri(p10, p01, p11, n1, n0, n1, [0.5, 0.1], [0.5, 0.25], [0.5, 0.25], 0, 0, 0, 0);
    }
  }

  // 3 primary angled 3D limb stubs spreading from upper trunk
  for (let b = 0; b < 3; b++) {
    const ang = (b * Math.PI * 2) / 3 + 0.4;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const y0 = 2.9 + b * 0.25;
    const y1 = 5.4 + b * 0.2;
    const rOut = 1.15;
    const perpX = -sa * 0.08;
    const perpZ = ca * 0.08;
    const a: [number, number, number] = [ca * 0.12 - perpX, y0, sa * 0.12 - perpZ];
    const bPt: [number, number, number] = [ca * 0.12 + perpX, y0, sa * 0.12 + perpZ];
    const cPt: [number, number, number] = [ca * rOut + perpX * 0.4, y1, sa * rOut + perpZ * 0.4];
    const dPt: [number, number, number] = [ca * rOut - perpX * 0.4, y1, sa * rOut - perpZ * 0.4];
    const nUp: [number, number, number] = [ca * 0.5, 0.86, sa * 0.5];
    pushTri(a, cPt, bPt, nUp, nUp, nUp, [0.5, 0.2], [0.5, 0.3], [0.5, 0.2], 0, 0.2, 0.4, 0.2);
    pushTri(a, dPt, cPt, nUp, nUp, nUp, [0.5, 0.2], [0.5, 0.3], [0.5, 0.3], 0, 0.2, 0.4, 0.4);
  }

  // 4 intersecting winter crown cards spanning y=0..9.2m (u=0..1, v=0..1)
  const halfW = 3.8;
  for (let p = 0; p < 4; p++) {
    const ang = (p * Math.PI) / 4;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const nLenEdge = Math.hypot(0.75, 0.66) || 1;
    const nL: [number, number, number] = [(-ca * 0.75) / nLenEdge, 0.66 / nLenEdge, (-sa * 0.75) / nLenEdge];
    const nR: [number, number, number] = [(ca * 0.75) / nLenEdge, 0.66 / nLenEdge, (sa * 0.75) / nLenEdge];
    const nC: [number, number, number] = [0, 1, 0];

    const bl: [number, number, number] = [-ca * halfW, 0, -sa * halfW];
    const bc: [number, number, number] = [0, 0, 0];
    const br: [number, number, number] = [ca * halfW, 0, sa * halfW];
    const tl: [number, number, number] = [-ca * halfW, H, -sa * halfW];
    const tc: [number, number, number] = [0, H, 0];
    const tr: [number, number, number] = [ca * halfW, H, sa * halfW];

    pushTri(bl, bc, tc, nL, nC, nC, [0, 0], [0.5, 0], [0.5, 1], 4.0, 0.95, 0.3, 0.3);
    pushTri(bl, tc, tl, nL, nC, nL, [0, 0], [0.5, 1], [0, 1], 4.0, 0.95, 0.3, 0.95);
    pushTri(bc, br, tr, nC, nR, nR, [0.5, 0], [1, 0], [1, 1], 4.0, 0.3, 0.95, 0.95);
    pushTri(bc, tr, tc, nC, nR, nC, [0.5, 0], [1, 1], [0.5, 1], 4.0, 0.3, 0.95, 0.3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 3));
  geo.setIndex(idx);
  return geo;
}

/**
 * 12-triangle crossed-card LOD 1 winter deciduous silhouette (3 planes at 0, 60, 120 deg).
 */
function buildCrossedCardDeciduousGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const meta: number[] = []; // part=4.0, radial01, height01
  const idx: number[] = [];

  const H = 9.2;
  const halfW = 3.85;

  for (let p = 0; p < 3; p++) {
    const ang = (p * Math.PI) / 3;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const nLenEdge = Math.hypot(0.75, 0.66) || 1;
    const base = pos.length / 3;

    const verts = [
      {
        x: -ca * halfW,
        y: 0,
        z: -sa * halfW,
        nx: (-ca * 0.75) / nLenEdge,
        ny: 0.66 / nLenEdge,
        nz: (-sa * 0.75) / nLenEdge,
        u: 0.0,
        v: 0.0,
        rad: 0.95
      },
      { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, u: 0.5, v: 0.0, rad: 0.3 },
      {
        x: ca * halfW,
        y: 0,
        z: sa * halfW,
        nx: (ca * 0.75) / nLenEdge,
        ny: 0.66 / nLenEdge,
        nz: (sa * 0.75) / nLenEdge,
        u: 1.0,
        v: 0.0,
        rad: 0.95
      },
      {
        x: -ca * halfW,
        y: H,
        z: -sa * halfW,
        nx: (-ca * 0.75) / nLenEdge,
        ny: 0.66 / nLenEdge,
        nz: (-sa * 0.75) / nLenEdge,
        u: 0.0,
        v: 1.0,
        rad: 0.95
      },
      { x: 0, y: H, z: 0, nx: 0, ny: 1, nz: 0, u: 0.5, v: 1.0, rad: 0.3 },
      {
        x: ca * halfW,
        y: H,
        z: sa * halfW,
        nx: (ca * 0.75) / nLenEdge,
        ny: 0.66 / nLenEdge,
        nz: (sa * 0.75) / nLenEdge,
        u: 1.0,
        v: 1.0,
        rad: 0.95
      }
    ];

    for (const vtx of verts) {
      pos.push(vtx.x, vtx.y, vtx.z);
      norm.push(vtx.nx, vtx.ny, vtx.nz);
      uvs.push(vtx.u, vtx.v);
      meta.push(4.0, vtx.rad, vtx.y / H);
    }

    idx.push(
      base + 0, base + 1, base + 4,
      base + 0, base + 4, base + 3,
      base + 1, base + 2, base + 5,
      base + 1, base + 5, base + 4
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 3));
  geo.setIndex(idx);
  return geo;
}

export interface ChunkedConiferForest {
  group: THREE.Group;
  material: THREE.ShaderMaterial;
  shadowMaterial: THREE.ShaderMaterial;
  totalTrees: number;
  chunkCount: number;
  updateLOD: (cameraPos: THREE.Vector3, frustum: THREE.Frustum) => void;
  prepareShadowPass: (shadowFrustum: THREE.Frustum) => void;
  restoreMainPass: () => void;
  updateExaggeration: (exag: number) => void;
  dispose: () => void;
}

export function createChunkedConiferForest(options: {
  chunks: TreeChunk[];
  minEleM: number;
  exaggeration: number;
  preset: AlpineLightingConfig;
}): ChunkedConiferForest {
  const { chunks, minEleM, exaggeration, preset } = options;
  const group = new THREE.Group();
  const branchTexture = createPineBoughTexture();
  const cardTexture = createCrossedPineTexture();
  const deciduousTexture = createWinterDeciduousTexture();

  const treeVertexShader = `
    in vec3 aMeta;
    in float iSeed;

    uniform float uTime;

    out vec3 vWorldPos;
    out vec3 vNormal;
    out vec2 vUv;
    out vec3 vMeta;
    out float vTint;

    void main() {
      float widthMul = 1.04 + 0.24 * fract(iSeed * 3.71);
      float heightMul = 0.93 + 0.14 * fract(iSeed * 7.13);

      vec3 p = vec3(position.x * widthMul, position.y * heightMul, position.z * widthMul);
      float swayAmt = max(0.0, p.y - 1.2) * (0.03 + 0.05 * aMeta.y);
      vec4 instBase = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      p.x += sin(uTime * 1.4 + instBase.x * 0.13 + instBase.z * 0.11 + iSeed * 6.28) * swayAmt;

      vec4 worldPos = modelMatrix * instanceMatrix * vec4(p, 1.0);
      vec3 instScale = vec3(
        max(length(instanceMatrix[0].xyz), 0.01),
        max(length(instanceMatrix[1].xyz), 0.01),
        max(length(instanceMatrix[2].xyz), 0.01)
      );
      vec3 scaledN = normalize(vec3(
        normal.x / (max(widthMul, 0.01) * instScale.x * instScale.x),
        normal.y / (max(heightMul, 0.01) * instScale.y * instScale.y),
        normal.z / (max(widthMul, 0.01) * instScale.z * instScale.z)
      ));
      vWorldPos = worldPos.xyz;
      vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * scaledN);
      vUv = uv;
      vMeta = aMeta;
      vTint = iSeed;
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `;

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uBranchMap: { value: branchTexture },
      uCardMap: { value: cardTexture },
      uDeciduousMap: { value: deciduousTexture },
      uSunDir: { value: preset.sunDir.clone() },
      uSunColor: { value: preset.sunColor.clone() },
      uAmbientColor: { value: preset.ambientColor.clone() },
      uShadowTint: { value: preset.shadowTint.clone() },
      uFogColor: { value: preset.fogColor.clone() },
      uFogDensity: { value: preset.fogDensity },
      uTreeDark: { value: preset.treeDark.clone() },
      uTreeSnow: { value: preset.treeSnow.clone() }
    },
    vertexShader: treeVertexShader,
    fragmentShader: `
      ${ACES_GLSL}
      in vec3 vWorldPos;
      in vec3 vNormal;
      in vec2 vUv;
      in vec3 vMeta;
      in float vTint;

      out vec4 outColor;

      uniform sampler2D uBranchMap;
      uniform sampler2D uCardMap;
      uniform sampler2D uDeciduousMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uAmbientColor;
      uniform vec3 uShadowTint;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uTreeDark;
      uniform vec3 uTreeSnow;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float noise3(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = hash31(i);
        float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
        float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
        float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
        float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
        float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
        float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
        float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
        float nx00 = mix(n000, n100, f.x);
        float nx10 = mix(n010, n110, f.x);
        float nx01 = mix(n001, n101, f.x);
        float nx11 = mix(n011, n111, f.x);
        return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
      }

      void main() {
        vec3 N = normalize(vNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float dist = length(cameraPosition - vWorldPos);

        vec3 albedo;
        float snowWeight = 0.0;
        if (vMeta.x < 0.5) {
          float furrow = noise3(vec3(vWorldPos.x * 7.0, vWorldPos.y * 2.0, vWorldPos.z * 7.0));
          albedo = mix(vec3(0.11, 0.07, 0.05), vec3(0.24, 0.16, 0.11), furrow) * mix(0.65, 1.0, vMeta.z);
        } else if (vMeta.x > 3.5) {
          vec4 tex = texture(uDeciduousMap, vUv);
          if (tex.a < 0.30) discard;
          float frost = smoothstep(0.68, 0.92, tex.b) * smoothstep(0.62, 0.88, tex.r);
          vec3 mapleBark = vec3(0.24, 0.20, 0.17);
          vec3 birchBark = vec3(0.46, 0.44, 0.42);
          vec3 twigCol = mix(mapleBark, birchBark, fract(vTint * 2.3)) * (0.68 + 0.65 * tex.g);
          snowWeight = clamp(frost * mix(0.65, 1.1, vMeta.z), 0.0, 0.92);
          albedo = mix(twigCol, uTreeSnow, snowWeight);
        } else if (vMeta.x > 2.5) {
          vec4 tex = texture(uCardMap, vUv);
          if (tex.a < 0.38) discard;
          if (vMeta.z < 0.14 && vMeta.y < 0.42 && tex.g < 0.18 && tex.r > tex.b) {
            albedo = vec3(0.16, 0.11, 0.08);
          } else {
            float snowPatch = smoothstep(0.45, 0.85, tex.r);
            vec3 foliage = uTreeDark * (0.76 + 0.54 * vTint) * (0.68 + 1.12 * tex.g);
            float upBoost = smoothstep(-0.15, 0.65, N.y);
            snowWeight = clamp(snowPatch * (0.48 + 0.62 * upBoost) * mix(0.76, 1.15, vMeta.z), 0.0, 0.96);
            albedo = mix(foliage, uTreeSnow, snowWeight);
          }
        } else if (vMeta.x > 1.5) {
          vec4 tex = texture(uBranchMap, vUv);
          if (tex.a < 0.42) discard;
          float snowPatch = smoothstep(0.45, 0.85, tex.r);
          vec3 foliage = uTreeDark * (0.75 + 0.55 * vTint) * (0.65 + 1.15 * tex.g);
          float upBoost = smoothstep(-0.1, 0.65, N.y);
          snowWeight = clamp(snowPatch * (0.45 + 0.65 * upBoost) * mix(0.75, 1.15, vMeta.z), 0.0, 0.96);
          albedo = mix(foliage, uTreeSnow, snowWeight);
        } else {
          float needleGrain = noise3(vWorldPos * 3.4 + vec3(vTint * 17.0));
          float snowClump = noise3(vWorldPos * 1.2 + vec3(vTint * 9.0));
          vec3 foliage = uTreeDark * (0.72 + 0.52 * vTint) * (0.74 + 0.50 * needleGrain);
          float exposure = mix(0.68, 1.08, vMeta.y) * mix(0.75, 1.15, vMeta.z);
          float upMask = smoothstep(0.18, 0.62, N.y) * exposure;
          snowWeight = clamp(upMask * mix(0.42, 1.05, snowClump), 0.0, 0.96);
          albedo = mix(foliage, uTreeSnow, snowWeight);
        }

        float NdotL = dot(N, L);
        float wrapAmt = vMeta.x > 3.5 ? 0.48 : vMeta.x > 2.5 ? 0.46 : 0.36;
        float diff = clamp((NdotL + wrapAmt) / (1.0 + wrapAmt), 0.0, 1.0);
        float coreAO = vMeta.x < 0.5 ? 0.55 : mix(0.30, 1.0, smoothstep(0.05, 0.85, vMeta.y));
        float skirtAO = mix(0.48, 1.0, vMeta.z);
        float ao = coreAO * skirtAO;

        float rim = pow(max(dot(V, -L), 1e-4), 3.0) * vMeta.y * (1.0 - snowWeight * 0.6) * 0.30;
        vec3 direct = uSunColor * (diff * (0.72 + 0.28 * vMeta.y) + rim);
        vec3 skyFill = mix(uShadowTint, uAmbientColor, 0.5 + 0.5 * N.y);
        vec3 color = albedo * (direct + skyFill * 0.88) * ao;

        color = acesToneMap(color * 0.95);

        float fogAmt = uFogDensity > 0.0 ? 1.0 - exp(-pow(max(dist * uFogDensity, 1e-4), 1.38)) : 0.0;
        color = mix(color, uFogColor, clamp(fogAmt, 0.0, 1.0));
        outColor = vec4(color, 1.0);
      }
    `
  });

  const shadowMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    uniforms: {
      uTime: material.uniforms.uTime,
      uBranchMap: { value: branchTexture },
      uCardMap: { value: cardTexture },
      uDeciduousMap: { value: deciduousTexture }
    },
    vertexShader: treeVertexShader,
    fragmentShader: `
      in vec2 vUv;
      in vec3 vMeta;
      out vec4 outColor;
      uniform sampler2D uBranchMap;
      uniform sampler2D uCardMap;
      uniform sampler2D uDeciduousMap;
      void main() {
        if (vMeta.x > 3.5) {
          if (texture(uDeciduousMap, vUv).a < 0.30) discard;
        } else if (vMeta.x > 2.5) {
          if (texture(uCardMap, vUv).a < 0.38) discard;
        } else if (vMeta.x > 1.5 && texture(uBranchMap, vUv).a < 0.42) {
          discard;
        }
        outColor = vec4(0.0);
      }
    `
  });

  const con0BaseGeo = buildFeatheryConiferGeometry();
  const con1BaseGeo = buildCrossedCardConiferGeometry();
  const broad0BaseGeo = buildBroadHemlockClusterGeometry();
  const broad1BaseGeo = buildBroadLod1HemlockGeometry();
  const dec0BaseGeo = buildDeciduousHardwoodGeometry();
  const dec1BaseGeo = buildCrossedCardDeciduousGeometry();

  const makeChunkGeo = (
    base: THREE.BufferGeometry,
    seedAttr: THREE.InstancedBufferAttribute
  ): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', base.getAttribute('position'));
    g.setAttribute('normal', base.getAttribute('normal'));
    g.setAttribute('uv', base.getAttribute('uv'));
    g.setAttribute('aMeta', base.getAttribute('aMeta'));
    g.setIndex(base.getIndex());
    g.setAttribute('iSeed', seedAttr);
    return g;
  };

  interface ChunkSpeciesEntry {
    trees: TreePlacement[];
    minY: number;
    maxY: number;
    total: number;
    geo0: THREE.BufferGeometry;
    geo1: THREE.BufferGeometry;
    lod0Mesh: THREE.InstancedMesh;
    lod1Mesh: THREE.InstancedMesh;
    box: THREE.Box3;
  }

  const entries: ChunkSpeciesEntry[] = [];
  const dummy = new THREE.Object3D();
  let totalTrees = 0;

  const pushSpeciesBatch = (
    chunk: TreeChunk,
    trees: TreePlacement[],
    base0: THREE.BufferGeometry,
    base1: THREE.BufferGeometry
  ) => {
    const n = trees.length;
    if (n === 0) return;

    const seeds = new Float32Array(n);
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      seeds[i] = trees[i].seed;
      if (trees[i].y < minY) minY = trees[i].y;
      if (trees[i].y > maxY) maxY = trees[i].y;
    }
    const seedAttr = new THREE.InstancedBufferAttribute(seeds, 1);
    const geo0 = makeChunkGeo(base0, seedAttr);
    const geo1 = makeChunkGeo(base1, seedAttr);

    const lod0Mesh = new THREE.InstancedMesh(geo0, material, n);
    const lod1Mesh = new THREE.InstancedMesh(geo1, material, n);
    lod0Mesh.frustumCulled = false;
    lod1Mesh.frustumCulled = false;

    for (let i = 0; i < n; i++) {
      const t = trees[i];
      const hScale = t.scale;
      const wScale = t.widthScale ?? t.scale;
      dummy.position.set(t.x, (t.y - minEleM) * exaggeration, t.z);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(wScale, hScale, wScale);
      dummy.updateMatrix();
      lod0Mesh.setMatrixAt(i, dummy.matrix);
    }
    lod0Mesh.instanceMatrix.needsUpdate = true;
    lod1Mesh.instanceMatrix = lod0Mesh.instanceMatrix;
    lod1Mesh.visible = false;

    group.add(lod0Mesh);
    group.add(lod1Mesh);

    const box = new THREE.Box3(
      new THREE.Vector3(
        chunk.cx - chunk.halfX - 6,
        (minY - minEleM) * exaggeration - 2,
        chunk.cz - chunk.halfZ - 6
      ),
      new THREE.Vector3(
        chunk.cx + chunk.halfX + 6,
        (maxY - minEleM) * exaggeration + 34,
        chunk.cz + chunk.halfZ + 6
      )
    );

    entries.push({ trees, minY, maxY, total: n, geo0, geo1, lod0Mesh, lod1Mesh, box });
  };

  for (const chunk of chunks) {
    if (chunk.trees.length === 0) continue;
    totalTrees += chunk.trees.length;

    const spireConifers: TreePlacement[] = [];
    const broadClusters: TreePlacement[] = [];
    const deciduous: TreePlacement[] = [];
    for (let i = 0; i < chunk.trees.length; i++) {
      const t = chunk.trees[i];
      if (t.species === 'deciduous') deciduous.push(t);
      else if (t.seed < 0.45) broadClusters.push(t);
      else spireConifers.push(t);
    }

    pushSpeciesBatch(chunk, spireConifers, con0BaseGeo, con1BaseGeo);
    pushSpeciesBatch(chunk, broadClusters, broad0BaseGeo, broad1BaseGeo);
    pushSpeciesBatch(chunk, deciduous, dec0BaseGeo, dec1BaseGeo);
  }

  const updateLOD = (cameraPos: THREE.Vector3, frustum: THREE.Frustum) => {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!frustum.intersectsBox(e.box)) {
        e.lod0Mesh.visible = false;
        e.lod1Mesh.visible = false;
        continue;
      }
      const d = e.box.distanceToPoint(cameraPos);
      if (d < 145) {
        e.lod0Mesh.visible = true;
        e.lod0Mesh.count = e.total;
        e.lod1Mesh.visible = false;
      } else if (d < 1400) {
        e.lod0Mesh.visible = false;
        e.lod1Mesh.visible = true;
        e.lod1Mesh.count = e.total;
      } else {
        e.lod0Mesh.visible = false;
        e.lod1Mesh.visible = true;
        e.lod1Mesh.count = Math.max(1, Math.floor(e.total * 0.72));
      }
    }
  };

  const prepareShadowPass = (shadowFrustum: THREE.Frustum) => {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (shadowFrustum.intersectsBox(e.box)) {
        e.lod0Mesh.visible = false;
        e.lod1Mesh.visible = true;
        e.lod1Mesh.count = e.total;
        e.lod1Mesh.material = shadowMaterial;
      } else {
        e.lod0Mesh.visible = false;
        e.lod1Mesh.visible = false;
      }
    }
  };

  const restoreMainPass = () => {
    for (let i = 0; i < entries.length; i++) {
      entries[i].lod0Mesh.material = material;
      entries[i].lod1Mesh.material = material;
    }
  };

  const updateExaggeration = (exag: number) => {
    const mat4 = new THREE.Matrix4();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const { trees } = e;
      for (let k = 0; k < trees.length; k++) {
        e.lod0Mesh.getMatrixAt(k, mat4);
        mat4.elements[13] = (trees[k].y - minEleM) * exag;
        e.lod0Mesh.setMatrixAt(k, mat4);
      }
      e.lod0Mesh.instanceMatrix.needsUpdate = true;
      e.box.min.y = (e.minY - minEleM) * exag - 2;
      e.box.max.y = (e.maxY - minEleM) * exag + 34;
    }
  };

  const dispose = () => {
    branchTexture?.dispose();
    cardTexture?.dispose();
    deciduousTexture?.dispose();
    material.dispose();
    shadowMaterial.dispose();
    con0BaseGeo.dispose();
    con1BaseGeo.dispose();
    broad0BaseGeo.dispose();
    broad1BaseGeo.dispose();
    dec0BaseGeo.dispose();
    dec1BaseGeo.dispose();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      e.geo0.dispose();
      e.geo1.dispose();
      e.lod0Mesh.dispose();
      e.lod1Mesh.dispose();
    }
  };

  return {
    group,
    material,
    shadowMaterial,
    totalTrees,
    chunkCount: entries.length,
    updateLOD,
    prepareShadowPass,
    restoreMainPass,
    updateExaggeration,
    dispose
  };
}

export interface AnimatedChairSpec {
  loopId: number;
  pairLoopId: number;
  chairIndex: number;
  count: number;
  pathPts: THREE.Vector3[];
  cumLen: number[];
  totalLen: number;
  offsetDist: number;
  speedMps: number;
}

function mergeBoxParts(
  parts: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }>
): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (const p of parts) {
    const g = new THREE.BoxGeometry(p.w, p.h, p.d);
    g.translate(p.x, p.y, p.z);
    const pAttr = g.getAttribute('position');
    const nAttr = g.getAttribute('normal');
    const uAttr = g.getAttribute('uv');
    const gIdx = g.getIndex();
    const base = pos.length / 3;
    for (let i = 0; i < pAttr.count; i++) {
      pos.push(pAttr.getX(i), pAttr.getY(i), pAttr.getZ(i));
      norm.push(nAttr.getX(i), nAttr.getY(i), nAttr.getZ(i));
      uvs.push(uAttr.getX(i), uAttr.getY(i));
    }
    if (gIdx) {
      for (let i = 0; i < gIdx.count; i++) {
        idx.push(base + gIdx.getX(i));
      }
    }
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(idx);
  return out;
}

export interface LiftCableSample {
  loopId: number;
  cablePos: THREE.Vector3;
  cableYaw: number;
  distFromStartM: number;
  distFromEndM: number;
  lateralDistM: number;
  isGondola: boolean;
  isSurface: boolean;
}

export interface RiderLiftSync {
  loopId: number;
  distFromStartM: number;
  active: boolean;
}

interface LiftPolylinePath {
  loopId: number;
  pathPts: THREE.Vector3[];
  cumLen: number[];
  totalLen: number;
  isGondola: boolean;
  isSurface: boolean;
}

/**
 * Synthesizes straight aerial chairlift lines from GPX lift rides that are absent
 * from the resort's cached OSM infrastructure (e.g. removed/upgraded historic lifts).
 */
export function synthesizeMissingLiftsFromTracks(
  grid: DemGrid,
  existingLifts: ResortLiftWay[],
  tracks: SkiTrackDataset[]
): ResortLiftWay[] {
  const synthesized: ResortLiftWay[] = [];
  if (!tracks || tracks.length === 0) return synthesized;

  const toXZPolyline = (coords: [number, number][]): Array<[number, number]> =>
    coords.map(([lat, lon]) => latLonToLocalXZ(grid.origin, lat, lon));

  const coveragePolylines: Array<Array<[number, number]>> = [];
  for (const lift of existingLifts) {
    if (lift.coords.length >= 2) {
      coveragePolylines.push(toXZPolyline(lift.coords));
    }
  }

  const isCoveredByExisting = (
    sx: number,
    sz: number,
    ex: number,
    ez: number,
    chordM: number
  ): boolean => {
    if (coveragePolylines.length === 0 || chordM < 1) return false;
    const cDirX = (ex - sx) / chordM;
    const cDirZ = (ez - sz) / chordM;
    const sampleFracs = [0.2, 0.35, 0.5, 0.65, 0.8];

    for (let pIdx = 0; pIdx < coveragePolylines.length; pIdx++) {
      const poly = coveragePolylines[pIdx];
      const dists: number[] = [];

      for (let f = 0; f < sampleFracs.length; f++) {
        const u = sampleFracs[f];
        const px = sx + (ex - sx) * u;
        const pz = sz + (ez - sz) * u;
        let minSegDist = Infinity;

        for (let i = 0; i < poly.length - 1; i++) {
          const ax = poly[i][0];
          const az = poly[i][1];
          const bx = poly[i + 1][0];
          const bz = poly[i + 1][1];
          const dx = bx - ax;
          const dz = bz - az;
          const segLen2 = dx * dx + dz * dz;
          if (segLen2 < 1) continue;
          const segLen = Math.sqrt(segLen2);
          const align = Math.abs((dx / segLen) * cDirX + (dz / segLen) * cDirZ);
          if (align < 0.8) continue;

          const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / segLen2));
          const dist = Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
          if (dist < minSegDist) minSegDist = dist;
        }
        dists.push(minSegDist);
      }

      dists.sort((a, b) => a - b);
      if (dists[2] <= 42) return true;
    }

    return false;
  };

  for (const trk of tracks) {
    const pts = trk.points;
    if (!pts || pts.length < 8) continue;

    const xz: Array<[number, number]> = new Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      xz[i] = latLonToLocalXZ(grid.origin, pts[i][0], pts[i][1]);
    }

    const evaluateSubRun = (rawA: number, rawB: number) => {
      let a = rawA;
      let b = rawB;
      while (b - a > 4 && pts[a][3] < 3.5) a++;
      while (b - a > 4 && pts[b][3] < 3.5) b--;
      if (b - a < 4) return;

      const [sx, sz] = xz[a];
      const [ex, ez] = xz[b];
      const chordM = Math.hypot(ex - sx, ez - sz);
      if (chordM < 180) return;

      let pathDistM = 0;
      for (let k = a + 1; k <= b; k++) {
        pathDistM += Math.hypot(xz[k][0] - xz[k - 1][0], xz[k][1] - xz[k - 1][1]);
      }
      const linearity = pathDistM > 1e-3 ? chordM / pathDistM : 0;
      const eleGainM = pts[b][2] - pts[a][2];

      if (linearity < 0.96) return;
      if (!(eleGainM >= 30 || (Math.abs(eleGainM) >= 45 && chordM >= 350))) return;

      if (isCoveredByExisting(sx, sz, ex, ez, chordM)) return;

      const steps = Math.max(2, Math.round(chordM / 80));
      const coords: [number, number][] = [];
      const lat0 = pts[a][0];
      const lon0 = pts[a][1];
      const dLat = pts[b][0] - lat0;
      const dLon = pts[b][1] - lon0;
      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        coords.push([lat0 + dLat * u, lon0 + dLon * u]);
      }

      const newLift: ResortLiftWay = {
        name: 'Chairlift',
        type: 'chair_lift',
        coords
      };
      synthesized.push(newLift);
      coveragePolylines.push(toXZPolyline(coords));
    };

    const splitIntoStraightSubRuns = (segStart: number, segEnd: number) => {
      if (segEnd - segStart < 4) return;
      let subStart = segStart;
      let sx = xz[subStart][0];
      let sz = xz[subStart][1];
      let lastProj = 0;
      let anchorUX = 0;
      let anchorUZ = 0;
      let anchored = false;

      for (let k = segStart + 1; k <= segEnd; k++) {
        const kx = xz[k][0];
        const kz = xz[k][1];
        const dFromStart = Math.hypot(kx - sx, kz - sz);

        if (!anchored && dFromStart >= 90) {
          anchorUX = (kx - sx) / dFromStart;
          anchorUZ = (kz - sz) / dFromStart;
          anchored = true;
          lastProj = dFromStart;
          continue;
        }

        if (anchored) {
          const perp = Math.abs((kx - sx) * -anchorUZ + (kz - sz) * anchorUX);
          const proj = (kx - sx) * anchorUX + (kz - sz) * anchorUZ;
          if (perp > 16 || proj < lastProj - 5) {
            evaluateSubRun(subStart, k - 1);
            subStart = k;
            sx = kx;
            sz = kz;
            lastProj = 0;
            anchored = false;
          } else {
            lastProj = proj;
          }
        }
      }
      evaluateSubRun(subStart, segEnd);
    };

    let runStart = -1;
    for (let i = 0; i <= pts.length; i++) {
      const isBreak =
        i === pts.length ||
        pts[i][4] !== 2 ||
        (runStart !== -1 &&
          i > runStart &&
          (pts[i][5] - pts[i - 1][5] > 90 ||
            Math.abs(pts[i][0] - pts[i - 1][0]) > 0.005 ||
            Math.abs(pts[i][1] - pts[i - 1][1]) > 0.005));

      if (isBreak) {
        if (runStart !== -1) {
          splitIntoStraightSubRuns(runStart, i - 1);
          runStart = -1;
        }
        if (i < pts.length && pts[i][4] === 2) {
          runStart = i;
        }
      } else if (runStart === -1 && pts[i][4] === 2) {
        runStart = i;
      }
    }
  }

  return synthesized;
}

export function createChairliftSystem(options: {
  grid: DemGrid;
  infra: ResortInfraData | null;
  tracks: SkiTrackDataset[];
  exaggeration: number;
}): {
  group: THREE.Group;
  updateAnimation: (simTimeSec: number, riderSync?: RiderLiftSync) => void;
  sampleLiftCable: (
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    maxDistM?: number
  ) => LiftCableSample | null;
} {
  const { grid, infra, tracks, exaggeration } = options;
  const group = new THREE.Group();

  const baseLifts: ResortLiftWay[] = infra?.lifts ? [...infra.lifts] : [];
  const synthesizedLifts = synthesizeMissingLiftsFromTracks(grid, baseLifts, tracks);
  const lifts: ResortLiftWay[] = [...baseLifts, ...synthesizedLifts];

  if (lifts.length === 0) {
    return { group, updateAnimation: () => {}, sampleLiftCable: () => null };
  }

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x3b4454,
    roughness: 0.65,
    metalness: 0.45
  });
  const cableMat = new THREE.LineBasicMaterial({ color: 0x111827 });
  const chairMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.5,
    metalness: 0.35
  });
  const gondolaMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.28,
    metalness: 0.55
  });
  const terminalRoofMat = new THREE.MeshStandardMaterial({
    color: 0x1e3a5f,
    roughness: 0.48,
    metalness: 0.35
  });
  const carpetMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.85
  });

  const pylonGeo = new THREE.CylinderGeometry(0.28, 0.46, 1, 6);
  const armGeo = new THREE.BoxGeometry(4.6, 0.28, 0.34);
  const terminalCanopyGeo = new THREE.BoxGeometry(6.2, 2.0, 8.4);
  const terminalHousingGeo = new THREE.BoxGeometry(4.4, 2.4, 5.8);
  const terminalColGeo = new THREE.CylinderGeometry(0.32, 0.44, 1, 6);

  const openChairSpecs: AnimatedChairSpec[] = [];
  const gondolaSpecs: AnimatedChairSpec[] = [];
  const liftCablePaths: LiftPolylinePath[] = [];
  let nextLoopId = 1;

  const registerPolylinePath = (
    pts: THREE.Vector3[],
    isGondola: boolean,
    isSurface: boolean,
    loopId: number
  ) => {
    if (pts.length < 2) return;
    const cumLen: number[] = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += pts[i - 1].distanceTo(pts[i]);
      cumLen.push(total);
    }
    if (total < 12) return;
    liftCablePaths.push({
      loopId,
      pathPts: pts,
      cumLen,
      totalLen: total,
      isGondola,
      isSurface
    });
  };

  for (const lift of lifts) {
    if (lift.coords.length < 2) continue;
    const rawPts: THREE.Vector3[] = lift.coords.map(([lat, lon]) => {
      const [x, z] = latLonToLocalXZ(grid.origin, lat, lon);
      const y = (sampleElevation(grid, x, z) - grid.minEleM) * exaggeration;
      return new THREE.Vector3(x, y, z);
    });

    const liftType = (lift.type || 'chair_lift').toLowerCase();
    if (liftType === 'magic_carpet') {
      registerPolylinePath(rawPts, false, true, nextLoopId++);
      // Surface magic carpet corridor without tall aerial towers
      for (let i = 1; i < rawPts.length; i++) {
        const a = rawPts[i - 1];
        const b = rawPts[i];
        const segLen = a.distanceTo(b);
        if (segLen < 2) continue;
        const deck = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.35, segLen), carpetMat);
        deck.position.copy(a).add(b).multiplyScalar(0.5);
        deck.position.y += 0.22;
        deck.lookAt(b.x, b.y + 0.22, b.z);
        group.add(deck);
      }
      continue;
    }

    const isGondola =
      liftType === 'gondola' || liftType === 'cable_car' || liftType === 'mixed_lift';
    const isSurfaceTow =
      liftType === 't-bar' || liftType === 'drag_lift' || liftType === 'platter';
    const towerHeight = isGondola ? 12.0 : isSurfaceTow ? 6.0 : 10.5;
    if (isSurfaceTow) {
      registerPolylinePath(rawPts, false, true, nextLoopId++);
    }

    // Subdivide long spans (> 110 m) so pylons hug terrain undulations smoothly
    const densePts: THREE.Vector3[] = [rawPts[0].clone()];
    for (let i = 1; i < rawPts.length; i++) {
      const a = rawPts[i - 1];
      const b = rawPts[i];
      const segXZ = Math.hypot(b.x - a.x, b.z - a.z);
      if (segXZ > 110) {
        const subCount = Math.ceil(segXZ / 85);
        for (let s = 1; s < subCount; s++) {
          const u = s / subCount;
          const mx = a.x + (b.x - a.x) * u;
          const mz = a.z + (b.z - a.z) * u;
          const my = (sampleElevation(grid, mx, mz) - grid.minEleM) * exaggeration;
          densePts.push(new THREE.Vector3(mx, my, mz));
        }
      }
      densePts.push(b.clone());
    }

    // Sample pylons roughly every 75-95 m along lift line
    const pylonPts: THREE.Vector3[] = [densePts[0].clone()];
    let acc = 0;
    for (let i = 1; i < densePts.length; i++) {
      const d = densePts[i - 1].distanceTo(densePts[i]);
      acc += d;
      if (acc >= 75 || i === densePts.length - 1) {
        pylonPts.push(densePts[i].clone());
        acc = 0;
      }
    }
    if (pylonPts.length < 2) continue;

    // Add drive / return terminal stations at start & end of aerial lifts
    if (!isSurfaceTow) {
      for (const endIdx of [0, pylonPts.length - 1]) {
        const ep = pylonPts[endIdx];
        const neighbor = endIdx === 0 ? pylonPts[1] : pylonPts[pylonPts.length - 2];
        const tDir = new THREE.Vector3().subVectors(neighbor, ep);
        tDir.y = 0;
        if (tDir.lengthSq() < 1e-4) tDir.set(0, 0, -1);
        tDir.normalize();
        const yaw = Math.atan2(-tDir.x, -tDir.z);
        const termY = ep.y + towerHeight * 0.72;

        const canopy = new THREE.Mesh(terminalCanopyGeo, terminalRoofMat);
        canopy.position.set(ep.x, termY + 1.4, ep.z);
        canopy.rotation.y = yaw;
        group.add(canopy);

        const housing = new THREE.Mesh(terminalHousingGeo, chairMat);
        housing.position.set(ep.x, termY - 0.3, ep.z);
        housing.rotation.y = yaw;
        group.add(housing);

        const colH = Math.max(4, termY - ep.y + 1.6);
        for (const offsetZ of [-2.4, 2.4]) {
          const col = new THREE.Mesh(terminalColGeo, steelMat);
          col.scale.set(1, colH, 1);
          col.position.set(
            ep.x + tDir.x * offsetZ,
            ep.y + colH * 0.5 - 1.2,
            ep.z + tDir.z * offsetZ
          );
          group.add(col);
        }
      }
    }

    const cableLeftPts: THREE.Vector3[] = [];
    const cableRightPts: THREE.Vector3[] = [];

    for (let i = 0; i < pylonPts.length; i++) {
      const p = pylonPts[i];
      const next = pylonPts[Math.min(pylonPts.length - 1, i + 1)];
      const prev = pylonPts[Math.max(0, i - 1)];
      const dir = new THREE.Vector3().subVectors(next, prev);
      dir.y = 0;
      if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
      dir.normalize();
      const perp = new THREE.Vector3(-dir.z, 0, dir.x);

      const pylonMesh = new THREE.Mesh(pylonGeo, steelMat);
      pylonMesh.scale.set(1, towerHeight + 1.5, 1);
      pylonMesh.position.set(p.x, p.y + (towerHeight - 1.5) * 0.5, p.z);
      group.add(pylonMesh);

      const armMesh = new THREE.Mesh(armGeo, steelMat);
      armMesh.position.set(p.x, p.y + towerHeight, p.z);
      armMesh.rotation.y = Math.atan2(-dir.x, -dir.z);
      group.add(armMesh);

      const topL = p.clone().addScaledVector(perp, -2.0);
      topL.y += towerHeight;
      const topR = p.clone().addScaledVector(perp, 2.0);
      topR.y += towerHeight;

      if (i > 0) {
        const prevL = cableLeftPts[cableLeftPts.length - 1];
        const prevR = cableRightPts[cableRightPts.length - 1];
        const subSteps = 6;
        const spanLen = prevL.distanceTo(topL);
        const sagMax = Math.min(3.5, spanLen * 0.025);
        for (let s = 1; s <= subSteps; s++) {
          const u = s / subSteps;
          const sag = sagMax * 4 * u * (1 - u);
          const ptL = new THREE.Vector3().lerpVectors(prevL, topL, u);
          ptL.y -= sag;
          cableLeftPts.push(ptL);
          const ptR = new THREE.Vector3().lerpVectors(prevR, topR, u);
          ptR.y -= sag;
          cableRightPts.push(ptR);
        }
      } else {
        cableLeftPts.push(topL);
        cableRightPts.push(topR);
      }
    }

    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(cableLeftPts), cableMat));
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(cableRightPts), cableMat));

    const registerHaulLoop = (
      pts: THREE.Vector3[],
      reverse: boolean,
      loopId: number,
      pairLoopId: number
    ) => {
      const ordered = reverse ? [...pts].reverse() : pts;
      const cumLen: number[] = [0];
      let total = 0;
      for (let i = 1; i < ordered.length; i++) {
        total += ordered[i - 1].distanceTo(ordered[i]);
        cumLen.push(total);
      }
      if (total < 30) return;
      if (!isSurfaceTow) {
        liftCablePaths.push({
          loopId,
          pathPts: ordered,
          cumLen,
          totalLen: total,
          isGondola,
          isSurface: false
        });
      }
      const spacingM = isGondola ? 78 : 55;
      const speedMps = isGondola ? 5.8 : 4.5;
      const count = Math.max(2, Math.floor(total / spacingM));
      const targetSpecs = isGondola ? gondolaSpecs : openChairSpecs;
      for (let c = 0; c < count; c++) {
        targetSpecs.push({
          loopId,
          pairLoopId,
          chairIndex: c,
          count,
          pathPts: ordered,
          cumLen,
          totalLen: total,
          offsetDist: (c / count) * total,
          speedMps
        });
      }
    };

    const fwdLoopId = nextLoopId++;
    const revLoopId = nextLoopId++;
    registerHaulLoop(cableLeftPts, false, fwdLoopId, revLoopId);
    registerHaulLoop(cableRightPts, true, revLoopId, fwdLoopId);
  }

  let chairsMesh: THREE.InstancedMesh | null = null;
  if (openChairSpecs.length > 0) {
    const chairGeo = mergeBoxParts([
      { w: 0.12, h: 1.45, d: 0.12, x: 0, y: -0.75, z: 0 }, // hanger stem
      { w: 1.85, h: 0.14, d: 0.56, x: 0, y: -1.5, z: 0.06 }, // bench seat
      { w: 1.85, h: 0.56, d: 0.12, x: 0, y: -1.24, z: -0.22 } // backrest
    ]);
    chairsMesh = new THREE.InstancedMesh(chairGeo, chairMat, openChairSpecs.length);
    chairsMesh.frustumCulled = false;
    group.add(chairsMesh);
  }

  let gondolasMesh: THREE.InstancedMesh | null = null;
  if (gondolaSpecs.length > 0) {
    const gondolaGeo = mergeBoxParts([
      { w: 0.14, h: 0.85, d: 0.14, x: 0, y: -0.44, z: 0 }, // hanger grip arm
      { w: 2.05, h: 0.22, d: 1.72, x: 0, y: -0.86, z: 0 }, // metallic roof cap
      { w: 1.9, h: 2.05, d: 1.55, x: 0, y: -1.92, z: 0 } // tinted cabin body
    ]);
    gondolasMesh = new THREE.InstancedMesh(gondolaGeo, gondolaMat, gondolaSpecs.length);
    gondolasMesh.frustumCulled = false;
    group.add(gondolasMesh);
  }

  const dummy = new THREE.Object3D();
  const pos = new THREE.Vector3();
  const nextPos = new THREE.Vector3();

  const samplePath = (spec: AnimatedChairSpec, distM: number, out: THREE.Vector3) => {
    const d = ((distM % spec.totalLen) + spec.totalLen) % spec.totalLen;
    let lo = 0;
    let hi = spec.cumLen.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (spec.cumLen[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(1e-4, spec.cumLen[hi] - spec.cumLen[lo]);
    const frac = (d - spec.cumLen[lo]) / segLen;
    out.lerpVectors(spec.pathPts[lo], spec.pathPts[hi], frac);
  };

  const loopPhaseOffsetM = new Map<number, number>();

  const animateGroup = (
    mesh: THREE.InstancedMesh | null,
    specs: AnimatedChairSpec[],
    simTimeSec: number,
    riderSync?: RiderLiftSync
  ) => {
    if (!mesh) return;
    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      let d: number;

      if (riderSync?.active && spec.loopId === riderSync.loopId) {
        loopPhaseOffsetM.set(spec.loopId, riderSync.distFromStartM - simTimeSec * spec.speedMps);
        if (spec.chairIndex === 0) {
          dummy.scale.set(0, 0, 0);
          dummy.position.set(0, -9999, 0);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
          continue;
        }
        d = riderSync.distFromStartM + spec.offsetDist;
      } else if (riderSync?.active && spec.pairLoopId === riderSync.loopId) {
        const dBasePair = riderSync.distFromStartM + 0.5 * (spec.totalLen / spec.count);
        loopPhaseOffsetM.set(spec.loopId, dBasePair - simTimeSec * spec.speedMps);
        d = dBasePair + spec.offsetDist;
      } else {
        const phaseOff = loopPhaseOffsetM.get(spec.loopId) ?? 0;
        d = spec.offsetDist + simTimeSec * spec.speedMps + phaseOff;
      }

      samplePath(spec, d, pos);
      samplePath(spec, d + 2.0, nextPos);
      dummy.scale.set(1, 1, 1);
      dummy.position.copy(pos);
      dummy.rotation.set(0, Math.atan2(nextPos.x - pos.x, nextPos.z - pos.z), 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };

  const updateAnimation = (simTimeSec: number, riderSync?: RiderLiftSync) => {
    animateGroup(chairsMesh, openChairSpecs, simTimeSec, riderSync);
    animateGroup(gondolasMesh, gondolaSpecs, simTimeSec, riderSync);
  };

  const sampleLiftCable = (
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    maxDistM = 35
  ): LiftCableSample | null => {
    if (liftCablePaths.length === 0) return null;
    const dLen = Math.hypot(dirX, dirZ) || 1;
    const ndx = dirX / dLen;
    const ndz = dirZ / dLen;

    let bestScore = Infinity;
    let bestResult: LiftCableSample | null = null;

    for (let pIdx = 0; pIdx < liftCablePaths.length; pIdx++) {
      const lp = liftCablePaths[pIdx];
      const pts = lp.pathPts;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const segXZ2 = dx * dx + dz * dz;
        if (segXZ2 < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / segXZ2));
        const px = a.x + dx * t;
        const pz = a.z + dz * t;
        const lateralDistM = Math.hypot(x - px, z - pz);
        if (lateralDistM > maxDistM) continue;

        const segXZ = Math.sqrt(segXZ2);
        const sDirX = dx / segXZ;
        const sDirZ = dz / segXZ;
        const dot = sDirX * ndx + sDirZ * ndz;
        const score = lateralDistM + (dot < 0 ? 12 : 0);

        if (score < bestScore) {
          bestScore = score;
          const cablePos = new THREE.Vector3().lerpVectors(a, b, t);
          const seg3DLen = a.distanceTo(b);
          const distFromStartM = lp.cumLen[i] + t * seg3DLen;
          const distFromEndM = Math.max(0, lp.totalLen - distFromStartM);
          bestResult = {
            loopId: lp.loopId,
            cablePos,
            cableYaw: Math.atan2(-sDirX, -sDirZ),
            distFromStartM,
            distFromEndM,
            lateralDistM,
            isGondola: lp.isGondola,
            isSurface: lp.isSurface
          };
        }
      }
    }

    return bestResult;
  };

  updateAnimation(0);
  return { group, updateAnimation, sampleLiftCable };
}

export function createBuildingsMesh(options: {
  grid: DemGrid;
  infra: ResortInfraData | null;
  exaggeration: number;
}): THREE.Group {
  const { grid, infra, exaggeration } = options;
  const group = new THREE.Group();
  if (!infra || infra.buildings.length === 0) return group;

  const timberWallMat = new THREE.MeshStandardMaterial({
    color: 0x5b4636,
    roughness: 0.85,
    metalness: 0.06
  });
  const slateWallMat = new THREE.MeshStandardMaterial({
    color: 0x4b5563,
    roughness: 0.82,
    metalness: 0.10
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xe8eff7,
    roughness: 0.72,
    metalness: 0.05
  });

  for (const b of infra.buildings) {
    if (b.coords.length < 3) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let sumX = 0, sumZ = 0;
    const ptsXZ: Array<[number, number]> = [];
    for (const [lat, lon] of b.coords) {
      const [x, z] = latLonToLocalXZ(grid.origin, lat, lon);
      ptsXZ.push([x, z]);
      sumX += x;
      sumZ += z;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    if (ptsXZ.length > 3) {
      const first = ptsXZ[0];
      const last = ptsXZ[ptsXZ.length - 1];
      if (Math.hypot(last[0] - first[0], last[1] - first[1]) < 0.05) {
        ptsXZ.pop();
      }
    }
    if (ptsXZ.length < 3) continue;

    const cx = sumX / b.coords.length;
    const cz = sumZ / b.coords.length;
    if (cx < grid.minX || cx > grid.maxX || cz < grid.minZ || cz > grid.maxZ) continue;

    const baseY = (sampleElevation(grid, cx, cz) - grid.minEleM) * exaggeration;
    const h = b.heightM;

    let area2 = 0;
    for (let i = 0; i < ptsXZ.length; i++) {
      const j = (i + 1) % ptsXZ.length;
      area2 += ptsXZ[i][0] * ptsXZ[j][1] - ptsXZ[j][0] * ptsXZ[i][1];
    }
    const approxArea = Math.abs(area2) * 0.5;
    const wallMat = approxArea > 350 ? timberWallMat : slateWallMat;

    if (approxArea >= 12) {
      try {
        const shape = new THREE.Shape();
        shape.moveTo(ptsXZ[0][0] - cx, -(ptsXZ[0][1] - cz));
        for (let i = 1; i < ptsXZ.length; i++) {
          shape.lineTo(ptsXZ[i][0] - cx, -(ptsXZ[i][1] - cz));
        }
        shape.closePath();

        // Extrude along +Z then rotateX(-PI/2) so (sx, sy, sz) maps to world (sx, sz, -sy)
        const wallGeo = new THREE.ExtrudeGeometry(shape, {
          depth: h + 3.5,
          bevelEnabled: false,
          curveSegments: 1
        });
        wallGeo.rotateX(-Math.PI / 2);
        const wallMesh = new THREE.Mesh(wallGeo, wallMat);
        wallMesh.position.set(cx, baseY - 3.5, cz);
        group.add(wallMesh);

        const roofGeo = new THREE.ExtrudeGeometry(shape, {
          depth: 0.65,
          bevelEnabled: true,
          bevelSize: 0.35,
          bevelThickness: 0.25,
          bevelSegments: 1,
          curveSegments: 1
        });
        roofGeo.rotateX(-Math.PI / 2);
        const roofMesh = new THREE.Mesh(roofGeo, roofMat);
        roofMesh.position.set(cx, baseY + h, cz);
        group.add(roofMesh);
        continue;
      } catch {
        // Fallback below if malformed OSM polygon fails triangulation
      }
    }

    const w = Math.max(4, Math.min(85, maxX - minX));
    const d = Math.max(4, Math.min(85, maxZ - minZ));
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h + 3.5, d), wallMat);
    wall.position.set(cx, baseY + h * 0.5 - 1.75, cz);
    group.add(wall);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 1.0, 1.1, d + 1.0), roofMat);
    roof.position.set(cx, baseY + h + 0.35, cz);
    group.add(roof);
  }

  return group;
}

export type AlpineRibbonMode = 'full' | 'fade' | 'off';

export interface AlpineTrackRibbons {
  group: THREE.Group;
  setOpacityScale: (scale: number) => void;
}

export function createTrackRibbons(options: {
  grid: DemGrid;
  tracks: SkiTrackDataset[];
  selectedTrack: SkiTrackDataset | null;
  selectedRun: SkiRunSegment | null;
  colorMode: ColorMode;
  hideChairlifts: boolean;
  exaggeration: number;
}): AlpineTrackRibbons {
  const {
    grid,
    tracks,
    selectedTrack,
    selectedRun,
    colorMode,
    hideChairlifts,
    exaggeration
  } = options;
  const group = new THREE.Group();
  if (tracks.length === 0) {
    return { group, setOpacityScale: () => {} };
  }

  let globalMinEle = 99999;
  let globalMaxEle = 0;
  for (const t of tracks) {
    if (t.minAltitudeM > 0 && t.minAltitudeM < globalMinEle) globalMinEle = t.minAltitudeM;
    if (t.maxAltitudeM > globalMaxEle) globalMaxEle = t.maxAltitudeM;
  }
  if (globalMinEle > globalMaxEle) globalMinEle = 0;

  const ribbonPos: number[] = [];
  const ribbonCol: number[] = [];
  const ribbonAlpha: number[] = [];
  const ribbonIdx: number[] = [];

  const shadowPos: number[] = [];
  const shadowAlpha: number[] = [];
  const shadowIdx: number[] = [];

  const tmpColor = new THREE.Color();

  tracks.forEach((trk, sessionIdx) => {
    const pts = trk.points;
    if (!pts || pts.length < 2) return;

    const hasRunFocus = Boolean(selectedRun && selectedTrack?.id === trk.id);
    const isIndexInRun = (idx: number) =>
      hasRunFocus &&
      selectedRun !== null &&
      idx >= selectedRun.startIdx &&
      idx <= selectedRun.endIdx;

    const pushSegment = (startIdx: number, endIdx: number) => {
      if (endIdx - startIdx < 1) return;
      const baseVert = ribbonPos.length / 3;
      const baseShadow = shadowPos.length / 3;
      let validCount = 0;

      for (let i = startIdx; i <= endIdx; i++) {
        const pt = pts[i];
        const segType = pt[4];
        const isLift = segType === 2 && colorMode === 'activity';
        const inRun = isIndexInRun(i);

        const [x, z] = latLonToLocalXZ(grid.origin, pt[0], pt[1]);
        const groundY = (sampleElevation(grid, x, z) - grid.minEleM) * exaggeration;

        const prevPt = pts[Math.max(startIdx, i - 1)];
        const nextPt = pts[Math.min(endIdx, i + 1)];
        const [px0, pz0] = latLonToLocalXZ(grid.origin, prevPt[0], prevPt[1]);
        const [px1, pz1] = latLonToLocalXZ(grid.origin, nextPt[0], nextPt[1]);
        let dx = px1 - px0;
        let dz = pz1 - pz0;
        const len = Math.hypot(dx, dz) || 1;
        dx /= len;
        dz /= len;
        const perpX = -dz;
        const perpZ = dx;

        const halfW = hasRunFocus ? (inRun ? 1.05 : 0.45) : selectedTrack ? 0.85 : 0.65;
        const alpha = hasRunFocus ? (inRun ? 0.96 : 0.18) : isLift ? 0.55 : 0.92;
        const hex = getPointColor(
          colorMode,
          pt[3],
          pt[2],
          segType,
          globalMinEle,
          globalMaxEle,
          sessionIdx
        );
        tmpColor.set(hex);

        const liftBoost = segType === 2 ? 0.9 : 0.58;
        ribbonPos.push(
          x - perpX * halfW,
          groundY + liftBoost,
          z - perpZ * halfW,
          x + perpX * halfW,
          groundY + liftBoost,
          z + perpZ * halfW
        );
        ribbonCol.push(tmpColor.r, tmpColor.g, tmpColor.b, tmpColor.r, tmpColor.g, tmpColor.b);
        ribbonAlpha.push(alpha, alpha);

        const shW = halfW * 1.4;
        shadowPos.push(
          x - perpX * shW,
          groundY + 0.12,
          z - perpZ * shW,
          x + perpX * shW,
          groundY + 0.12,
          z + perpZ * shW
        );
        shadowAlpha.push(alpha * 0.34, alpha * 0.34);
        validCount++;
      }

      for (let k = 0; k < validCount - 1; k++) {
        const a = baseVert + k * 2;
        ribbonIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        const sa = baseShadow + k * 2;
        shadowIdx.push(sa, sa + 2, sa + 1, sa + 1, sa + 2, sa + 3);
      }
    };

    let segStart = 0;
    for (let i = 1; i < pts.length; i++) {
      const pt = pts[i];
      const prev = pts[i - 1];
      const isGap =
        pt[4] === -1 ||
        Math.abs(pt[0] - prev[0]) > 0.0025 ||
        Math.abs(pt[1] - prev[1]) > 0.003 ||
        (hideChairlifts && (pt[4] === 2) !== (prev[4] === 2));

      if (isGap) {
        if (!(hideChairlifts && prev[4] === 2)) {
          pushSegment(segStart, i - 1);
        }
        segStart = i;
      }
    }
    if (!(hideChairlifts && pts[pts.length - 1][4] === 2)) {
      pushSegment(segStart, pts.length - 1);
    }
  });

  let shMat: THREE.ShaderMaterial | null = null;
  let rMat: THREE.ShaderMaterial | null = null;

  if (ribbonPos.length > 0) {
    const shGeo = new THREE.BufferGeometry();
    shGeo.setAttribute('position', new THREE.Float32BufferAttribute(shadowPos, 3));
    shGeo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(shadowAlpha, 1));
    shGeo.setIndex(shadowIdx);
    shMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uOpacityScale: { value: 1.0 }
      },
      vertexShader: `
        in float aAlpha;
        out float vAlpha;
        void main() {
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        in float vAlpha;
        uniform float uOpacityScale;
        out vec4 outColor;
        void main() {
          outColor = vec4(0.06, 0.12, 0.22, vAlpha * uOpacityScale);
        }
      `
    });
    const shMesh = new THREE.Mesh(shGeo, shMat);
    shMesh.frustumCulled = false;
    group.add(shMesh);

    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.Float32BufferAttribute(ribbonPos, 3));
    rGeo.setAttribute('color', new THREE.Float32BufferAttribute(ribbonCol, 3));
    rGeo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(ribbonAlpha, 1));
    rGeo.setIndex(ribbonIdx);
    rMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexColors: true,
      uniforms: {
        uOpacityScale: { value: 1.0 }
      },
      vertexShader: `
        in float aAlpha;
        out vec3 vCol;
        out float vAlpha;
        void main() {
          vCol = color;
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        in vec3 vCol;
        in float vAlpha;
        uniform float uOpacityScale;
        out vec4 outColor;
        void main() {
          outColor = vec4(vCol * 1.15, vAlpha * uOpacityScale);
        }
      `
    });
    const rMesh = new THREE.Mesh(rGeo, rMat);
    rMesh.frustumCulled = false;
    group.add(rMesh);
  }

  const setOpacityScale = (scale: number) => {
    const s = Math.max(0, Math.min(1, scale));
    if (s <= 0.005) {
      group.visible = false;
      return;
    }
    group.visible = true;
    if (shMat) shMat.uniforms.uOpacityScale.value = s;
    if (rMat) rMat.uniforms.uOpacityScale.value = s;
  };

  return { group, setOpacityScale };
}

export type AlpineRiderType = 'snowboarder' | 'skier';

/**
 * Dedicated chairlift carrier attached to the Chase rider rig while riding an aerial lift.
 * Forward travel direction matches `riderGroup` (-Z), with top cable clamp at y = 2.18 m.
 */
export function createRiderChairMesh(): THREE.Group {
  const group = new THREE.Group();

  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.45,
    metalness: 0.45
  });
  const cushionMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.78,
    metalness: 0.1
  });
  const barMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.35,
    metalness: 0.65
  });

  const seat = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.14, 0.56), cushionMat);
  seat.position.set(0, 0.68, 0.02);
  group.add(seat);

  const backrest = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.56, 0.12), cushionMat);
  backrest.position.set(0, 0.94, 0.26);
  group.add(backrest);

  const hangerStem = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.12), frameMat);
  hangerStem.position.set(0, 1.43, 0.0);
  group.add(hangerStem);

  const cableClamp = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.34), barMat);
  cableClamp.position.set(0, 2.18, 0);
  group.add(cableClamp);

  const safetyBar = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.05, 0.05), barMat);
  safetyBar.position.set(0, 1.06, -0.24);
  group.add(safetyBar);

  for (const sx of [-0.86, 0.86]) {
    const sideArm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 0.05), barMat);
    sideArm.position.set(sx, 0.89, -0.24);
    group.add(sideArm);
  }

  return group;
}

export interface AnimatedSnowboarder {
  group: THREE.Group;
  updatePose: (
    lean: number,
    speedMps: number,
    elapsedSec: number,
    isLift: boolean,
    slopeRad?: number
  ) => void;
}

export function createChaseSnowboarderMesh(): AnimatedSnowboarder {
  const group = new THREE.Group();

  const boardMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.3,
    metalness: 0.25
  });
  const edgeMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.25,
    metalness: 0.7
  });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.28 });
  const bindingMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.75 });
  const pantMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72 });
  const jacketMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.52 });
  const hoodMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.6 });
  const packMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.75 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.7 });
  const helmetMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28 });
  const goggleMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.15,
    metalness: 0.35
  });

  // Sculpted twin-tip snowboard with rounded nose/tail rocker & steel edge
  const boardGroup = new THREE.Group();
  group.add(boardGroup);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 1.38), boardMat);
  deck.position.set(0, 0.03, 0);
  boardGroup.add(deck);

  const steelEdge = new THREE.Mesh(new THREE.BoxGeometry(0.335, 0.015, 1.36), edgeMat);
  steelEdge.position.set(0, 0.022, 0);
  boardGroup.add(steelEdge);

  const centerStripe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.034, 1.28), stripeMat);
  centerStripe.position.set(0, 0.032, 0);
  boardGroup.add(centerStripe);

  const tipGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.028, 14);
  const noseTip = new THREE.Mesh(tipGeo, boardMat);
  noseTip.position.set(0, 0.068, -0.74);
  noseTip.rotation.x = -0.34;
  boardGroup.add(noseTip);

  const tailTip = new THREE.Mesh(tipGeo, boardMat);
  tailTip.position.set(0, 0.068, 0.74);
  tailTip.rotation.x = 0.34;
  boardGroup.add(tailTip);

  // Bindings + boots
  for (const [bz, yaw] of [
    [-0.27, 0.25],
    [0.27, -0.1]
  ] as const) {
    const binding = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.065, 0.15), bindingMat);
    binding.position.set(0, 0.06, bz);
    binding.rotation.y = yaw;
    boardGroup.add(binding);

    const boot = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.13, 4, 8), bootMat);
    boot.position.set(0.01, 0.15, bz);
    boot.rotation.y = yaw;
    boardGroup.add(boot);
  }

  // Articulated hip/legs rig for knee flex
  const hipsGroup = new THREE.Group();
  hipsGroup.position.set(0.02, 0.8, 0);
  group.add(hipsGroup);

  const shinGeo = new THREE.CapsuleGeometry(0.088, 0.26, 4, 10);
  const thighGeo = new THREE.CapsuleGeometry(0.098, 0.24, 4, 10);

  const frontShin = new THREE.Mesh(shinGeo, pantMat);
  frontShin.position.set(0.02, -0.46, -0.25);
  frontShin.rotation.set(0.22, 0, 0.06);
  hipsGroup.add(frontShin);

  const backShin = new THREE.Mesh(shinGeo, pantMat);
  backShin.position.set(0.02, -0.46, 0.25);
  backShin.rotation.set(-0.22, 0, 0.06);
  hipsGroup.add(backShin);

  const frontThigh = new THREE.Mesh(thighGeo, pantMat);
  frontThigh.position.set(0.03, -0.18, -0.17);
  frontThigh.rotation.set(-0.24, 0, -0.05);
  hipsGroup.add(frontThigh);

  const backThigh = new THREE.Mesh(thighGeo, pantMat);
  backThigh.position.set(0.03, -0.18, 0.17);
  backThigh.rotation.set(0.24, 0, -0.05);
  hipsGroup.add(backThigh);

  // Sideways athletic upper body
  const upperBody = new THREE.Group();
  upperBody.position.set(0, 0.02, 0);
  upperBody.rotation.y = -0.88;
  hipsGroup.add(upperBody);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.3, 6, 12), jacketMat);
  torso.scale.set(1.18, 1.0, 0.78);
  torso.position.set(0, 0.26, 0);
  torso.rotation.x = 0.14;
  upperBody.add(torso);

  const hood = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), hoodMat);
  hood.position.set(0, 0.45, 0.13);
  hood.scale.set(1.1, 0.75, 0.85);
  upperBody.add(hood);

  const pack = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.22, 4, 8), packMat);
  pack.scale.set(1.15, 1.0, 0.65);
  pack.position.set(0, 0.28, 0.16);
  pack.rotation.x = 0.14;
  upperBody.add(pack);

  const armGeo = new THREE.CapsuleGeometry(0.062, 0.34, 4, 8);
  const gloveGeo = new THREE.SphereGeometry(0.068, 8, 8);

  const frontArm = new THREE.Group();
  frontArm.position.set(-0.22, 0.41, -0.02);
  frontArm.rotation.set(-0.32, 0, 0.82);
  const frontArmMesh = new THREE.Mesh(armGeo, jacketMat);
  frontArmMesh.position.set(0, -0.2, 0);
  const frontGlove = new THREE.Mesh(gloveGeo, gloveMat);
  frontGlove.position.set(0, -0.4, 0);
  frontArm.add(frontArmMesh, frontGlove);
  upperBody.add(frontArm);

  const backArm = new THREE.Group();
  backArm.position.set(0.22, 0.4, 0.04);
  backArm.rotation.set(0.26, 0, -0.86);
  const backArmMesh = new THREE.Mesh(armGeo, jacketMat);
  backArmMesh.position.set(0, -0.2, 0);
  const backGlove = new THREE.Mesh(gloveGeo, gloveMat);
  backGlove.position.set(0, -0.4, 0);
  backArm.add(backArmMesh, backGlove);
  upperBody.add(backArm);

  // Helmet + curved visor goggles turned forward down the fall line (-Z in group space)
  const headGroup = new THREE.Group();
  headGroup.position.set(0.01, 0.62, -0.04);
  hipsGroup.add(headGroup);

  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.145, 14, 12), helmetMat);
  helmet.scale.set(0.95, 1.04, 1.08);
  headGroup.add(helmet);

  const goggles = new THREE.Mesh(
    new THREE.CylinderGeometry(0.146, 0.146, 0.085, 12, 1, false, Math.PI - 0.75, 1.5),
    goggleMat
  );
  goggles.position.set(0, -0.01, -0.015);
  headGroup.add(goggles);

  const updatePose = (
    lean: number,
    speedMps: number,
    elapsedSec: number,
    isLift: boolean,
    slopeRad = 0
  ) => {
    if (isLift) {
      // Relaxed seated chairlift riding stance facing forward (-Z)
      hipsGroup.position.set(0.02, 0.78, 0.05);
      frontThigh.position.set(-0.11, -0.06, -0.16);
      backThigh.position.set(0.11, -0.06, -0.16);
      frontThigh.rotation.set(-1.25, 0, 0);
      backThigh.rotation.set(-1.25, 0, 0);

      frontShin.position.set(-0.11, -0.34, -0.32);
      backShin.position.set(0.11, -0.34, -0.32);
      frontShin.rotation.set(0.08, 0, 0);
      backShin.rotation.set(0.08, 0, 0);

      boardGroup.position.set(0, -0.04, -0.26);
      boardGroup.rotation.set(0.18, 0.32, 0);

      upperBody.rotation.set(0, 0, 0);
      frontArm.rotation.set(-0.55, 0, 0.22);
      backArm.rotation.set(-0.55, 0, -0.22);
      headGroup.rotation.y = 0;
      return;
    }

    const active = speedMps > 1.5;
    const bounce = active ? Math.sin(elapsedSec * 5.2) * 0.035 : 0;
    const crouch = active
      ? 0.05 + Math.min(0.11, Math.abs(lean) * 0.30 + Math.abs(slopeRad) * 0.14)
      : 0;
    hipsGroup.position.set(0.02, 0.8 - crouch + bounce, 0);

    // Restore standing/carving snowboard and limb offsets before applying carve angles
    boardGroup.position.set(0, 0, 0);
    boardGroup.rotation.set(0, 0, active ? -lean * 0.95 : 0);
    frontShin.position.set(0.02, -0.46, -0.25);
    backShin.position.set(0.02, -0.46, 0.25);
    frontShin.rotation.set(0.22 + crouch * 1.1, 0, 0.06);
    backShin.rotation.set(-0.22 - crouch * 1.1, 0, 0.06);

    frontThigh.position.set(0.03, -0.18, -0.17);
    backThigh.position.set(0.03, -0.18, 0.17);
    frontThigh.rotation.set(-0.24 - crouch * 1.3, 0, -0.05);
    backThigh.rotation.set(0.24 + crouch * 1.3, 0, -0.05);

    // Counter-rotate & balance torso into heel/toe carves
    upperBody.rotation.set(0, -0.88 + lean * 0.55, -lean * 0.45);
    frontArm.rotation.set(-0.32, 0, 0.82 + lean * 0.65 + bounce * 1.4);
    backArm.rotation.set(0.26, 0, -0.86 + lean * 0.65 - bounce * 1.4);
    headGroup.rotation.y = lean * 0.3;
  };

  return { group, updatePose };
}

export function createCarvedTrailSystem(maxPoints = 115): {
  mesh: THREE.Mesh;
  update: (worldPos: THREE.Vector3 | null, active: boolean, reset?: boolean) => void;
} {
  const positions = new Float32Array(maxPoints * 2 * 3);
  const alphas = new Float32Array(maxPoints * 2);
  const uvs = new Float32Array(maxPoints * 2 * 2);
  const indices: number[] = [];
  for (let i = 0; i < maxPoints; i++) {
    const frac = i / Math.max(1, maxPoints - 1);
    uvs[i * 4 + 0] = 0.0;
    uvs[i * 4 + 1] = frac;
    uvs[i * 4 + 2] = 1.0;
    uvs[i * 4 + 3] = frac;
  }
  for (let i = 0; i < maxPoints - 1; i++) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.setDrawRange(0, 0);

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      in float aAlpha;
      out float vAlpha;
      out float vCrossU;
      void main() {
        vAlpha = aAlpha;
        vCrossU = uv.x;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      in float vAlpha;
      in float vCrossU;
      out vec4 outColor;
      void main() {
        float distC = abs(vCrossU - 0.5) * 2.0; // 0 = trench center, 1 = outer edge
        float groove = 1.0 - smoothstep(0.18, 0.58, distC);
        float lip = smoothstep(0.45, 0.72, distC) * (1.0 - smoothstep(0.76, 0.98, distC));
        vec3 col = mix(vec3(0.20, 0.36, 0.56), vec3(0.96, 0.98, 1.0), lip);
        float edgeFeather = 1.0 - smoothstep(0.74, 1.0, distC);
        float a = vAlpha * max(groove * 0.92, lip * 0.65) * edgeFeather;
        outColor = vec4(col, a);
      }
    `
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;

  const history: THREE.Vector3[] = [];
  const halfW = 0.24;

  const rebuildBuffers = () => {
    if (history.length < 2) {
      geo.setDrawRange(0, 0);
      return;
    }
    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
    const alphaAttr = geo.getAttribute('aAlpha') as THREE.BufferAttribute;
    const pArr = posAttr.array as Float32Array;
    const aArr = alphaAttr.array as Float32Array;

    for (let i = 0; i < history.length; i++) {
      const cur = history[i];
      const prev = history[Math.max(0, i - 1)];
      const next = history[Math.min(history.length - 1, i + 1)];
      let dx = next.x - prev.x;
      let dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      const px = -dz;
      const pz = dx;

      const v = i * 6;
      pArr[v + 0] = cur.x - px * halfW;
      pArr[v + 1] = cur.y + 0.08;
      pArr[v + 2] = cur.z - pz * halfW;
      pArr[v + 3] = cur.x + px * halfW;
      pArr[v + 4] = cur.y + 0.08;
      pArr[v + 5] = cur.z + pz * halfW;

      const fade = Math.pow(i / (history.length - 1), 1.3) * 0.62;
      aArr[i * 2 + 0] = fade;
      aArr[i * 2 + 1] = fade;
    }
    posAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
    geo.setDrawRange(0, (history.length - 1) * 6);
  };

  const update = (worldPos: THREE.Vector3 | null, active: boolean, reset = false) => {
    if (reset || !active || !worldPos) {
      if (history.length > 0 && (reset || !worldPos)) {
        history.length = 0;
        geo.setDrawRange(0, 0);
      }
      mesh.visible = active && history.length >= 2;
      return;
    }

    mesh.visible = true;
    if (history.length > 0) {
      const last = history[history.length - 1];
      const dist = last.distanceTo(worldPos);
      if (dist > 28) {
        history.length = 0;
      } else if (dist < 1.25) {
        return;
      }
    }

    history.push(worldPos.clone());
    if (history.length > maxPoints) history.shift();
    rebuildBuffers();
  };

  return { mesh, update };
}

export function createTrailPropsSystem(options: {
  grid: DemGrid;
  pistes: ResortPisteWay[];
  exaggeration: number;
}): THREE.Group {
  const { grid, pistes, exaggeration } = options;
  const group = new THREE.Group();
  if (pistes.length === 0) return group;

  const poleMatrices: THREE.Matrix4[] = [];
  const gunMatrices: THREE.Matrix4[] = [];
  const signPostMatrices: THREE.Matrix4[] = [];
  const signPlateMatrices: THREE.Matrix4[] = [];
  const signColors: THREE.Color[] = [];

  const dummy = new THREE.Object3D();
  const seenProps: Array<[number, number]> = [];
  const tooClose = (x: number, z: number, minDist: number) =>
    seenProps.some(([px, pz]) => Math.hypot(px - x, pz - z) < minDist);

  const diffColor = (diff: ResortPisteWay['difficulty']) => {
    if (diff === 'green') return new THREE.Color(0x16a34a);
    if (diff === 'black' || diff === 'double-black') return new THREE.Color(0x1e293b);
    return new THREE.Color(0x2563eb);
  };

  for (const p of pistes) {
    if (p.isGlade || p.isArea || p.coords.length < 2) continue;

    const halfWidthM =
      p.difficulty === 'green' ? 14 : p.difficulty === 'black' || p.difficulty === 'double-black' ? 9 : 11;

    // Place trailhead difficulty marker post near origin of named pistes
    if (p.name && signPostMatrices.length < 64) {
      const [sx0, sz0] = latLonToLocalXZ(grid.origin, p.coords[0][0], p.coords[0][1]);
      const [sx1, sz1] = latLonToLocalXZ(grid.origin, p.coords[1][0], p.coords[1][1]);
      const d = Math.hypot(sx1 - sx0, sz1 - sz0) || 1;
      const perpX = -(sz1 - sz0) / d;
      const perpZ = (sx1 - sx0) / d;
      const px = sx0 + perpX * (halfWidthM + 2.0);
      const pz = sz0 + perpZ * (halfWidthM + 2.0);
      if (!tooClose(px, pz, 28)) {
        seenProps.push([px, pz]);
        const py = (sampleElevation(grid, px, pz) - grid.minEleM) * exaggeration;
        const yaw = Math.atan2(sx1 - sx0, sz1 - sz0);

        dummy.position.set(px, py + 1.0, pz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        signPostMatrices.push(dummy.matrix.clone());

        dummy.position.set(px, py + 2.05, pz);
        dummy.rotation.set(0, yaw, 0);
        dummy.updateMatrix();
        signPlateMatrices.push(dummy.matrix.clone());
        signColors.push(diffColor(p.difficulty));
      }
    }

    // Walk piste polyline to scatter bamboo boundary poles & snowmaking lances
    let distSincePole = 25;
    let distSinceGun = 40;
    let sideFlip = 1;

    for (let i = 1; i < p.coords.length; i++) {
      const [x0, z0] = latLonToLocalXZ(grid.origin, p.coords[i - 1][0], p.coords[i - 1][1]);
      const [x1, z1] = latLonToLocalXZ(grid.origin, p.coords[i][0], p.coords[i][1]);
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 2) continue;

      const dirX = (x1 - x0) / segLen;
      const dirZ = (z1 - z0) / segLen;
      const perpX = -dirZ;
      const perpZ = dirX;

      distSincePole += segLen;
      distSinceGun += segLen;

      if (distSincePole >= 58 && poleMatrices.length < 280) {
        distSincePole = 0;
        const px = x1 + perpX * sideFlip * (halfWidthM + 1.2);
        const pz = z1 + perpZ * sideFlip * (halfWidthM + 1.2);
        sideFlip *= -1;
        if (!tooClose(px, pz, 14)) {
          seenProps.push([px, pz]);
          const py = (sampleElevation(grid, px, pz) - grid.minEleM) * exaggeration;
          dummy.position.set(px, py + 0.95, pz);
          dummy.rotation.set(0, Math.atan2(dirX, dirZ), 0.1 * sideFlip);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          poleMatrices.push(dummy.matrix.clone());
        }
      }

      if (
        (p.difficulty === 'green' || p.difficulty === 'blue' || !p.difficulty) &&
        distSinceGun >= 135 &&
        gunMatrices.length < 75
      ) {
        distSinceGun = 0;
        const gx = x1 - perpX * (halfWidthM + 2.4);
        const gz = z1 - perpZ * (halfWidthM + 2.4);
        if (!tooClose(gx, gz, 24)) {
          seenProps.push([gx, gz]);
          const gy = (sampleElevation(grid, gx, gz) - grid.minEleM) * exaggeration;
          dummy.position.set(gx, gy + 2.2, gz);
          dummy.rotation.set(0, Math.atan2(perpX, perpZ), -0.42);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          gunMatrices.push(dummy.matrix.clone());
        }
      }
    }
  }

  if (poleMatrices.length > 0) {
    const poleGeo = new THREE.CylinderGeometry(0.04, 0.048, 2.2, 5);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.55 });
    const mesh = new THREE.InstancedMesh(poleGeo, poleMat, poleMatrices.length);
    mesh.frustumCulled = false;
    poleMatrices.forEach((m, idx) => mesh.setMatrixAt(idx, m));
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  if (gunMatrices.length > 0) {
    const gunGeo = new THREE.CylinderGeometry(0.06, 0.085, 5.2, 6);
    const gunMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.35,
      metalness: 0.65
    });
    const mesh = new THREE.InstancedMesh(gunGeo, gunMat, gunMatrices.length);
    mesh.frustumCulled = false;
    gunMatrices.forEach((m, idx) => mesh.setMatrixAt(idx, m));
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  if (signPostMatrices.length > 0) {
    const postGeo = new THREE.BoxGeometry(0.12, 2.3, 0.12);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.85 });
    const postMesh = new THREE.InstancedMesh(postGeo, postMat, signPostMatrices.length);
    postMesh.frustumCulled = false;
    signPostMatrices.forEach((m, idx) => postMesh.setMatrixAt(idx, m));
    postMesh.instanceMatrix.needsUpdate = true;
    group.add(postMesh);

    const plateGeo = new THREE.BoxGeometry(0.72, 0.72, 0.07);
    const plateMat = new THREE.MeshStandardMaterial({ roughness: 0.45 });
    const plateMesh = new THREE.InstancedMesh(plateGeo, plateMat, signPlateMatrices.length);
    plateMesh.frustumCulled = false;
    signPlateMatrices.forEach((m, idx) => {
      plateMesh.setMatrixAt(idx, m);
      plateMesh.setColorAt(idx, signColors[idx]);
    });
    plateMesh.instanceMatrix.needsUpdate = true;
    if (plateMesh.instanceColor) plateMesh.instanceColor.needsUpdate = true;
    group.add(plateMesh);
  }

  return group;
}

export function createChaseSkierMesh(): THREE.Group {
  const group = new THREE.Group();

  const skiMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.35 });
  const pantMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
  const jacketMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.55 });
  const helmetMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 });
  const goggleMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.2 });

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rz = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    group.add(m);
  };

  // Forward direction is -Z
  addBox(0.12, 0.04, 1.7, -0.18, 0.03, 0, skiMat);
  addBox(0.12, 0.04, 1.7, 0.18, 0.03, 0, skiMat);
  addBox(0.16, 0.78, 0.18, -0.16, 0.45, 0.03, pantMat);
  addBox(0.16, 0.78, 0.18, 0.16, 0.45, 0.03, pantMat);
  addBox(0.46, 0.58, 0.28, 0, 1.05, -0.05, jacketMat);
  addBox(0.12, 0.48, 0.14, -0.32, 0.98, -0.1, jacketMat, 0.28);
  addBox(0.12, 0.48, 0.14, 0.32, 0.98, -0.1, jacketMat, -0.28);
  addBox(0.26, 0.26, 0.28, 0, 1.48, -0.1, helmetMat);
  addBox(0.22, 0.09, 0.04, 0, 1.49, -0.24, goggleMat);

  return group;
}

function createSoftCircleTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.65)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export function createSnowFlurriesSystem(count = 420): {
  points: THREE.Points;
  update: (camPos: THREE.Vector3, elapsedSec: number, visible: boolean) => void;
} {
  const rand = mulberry32(8191);
  const seeds: Array<{ ox: number; oy: number; oz: number; spd: number }> = [];
  const positions = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    seeds.push({
      ox: (rand() - 0.5) * 60,
      oy: rand() * 26,
      oz: (rand() - 0.5) * 60,
      spd: 2.0 + rand() * 2.2
    });
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const spriteTex = createSoftCircleTexture();
  const mat = new THREE.PointsMaterial({
    color: 0xf1f5f9,
    size: 0.34,
    map: spriteTex ?? undefined,
    transparent: true,
    opacity: 0.75,
    depthWrite: false
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  const update = (camPos: THREE.Vector3, elapsedSec: number, visible: boolean) => {
    points.visible = visible;
    if (!visible) return;
    const attr = geo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < count; i++) {
      const s = seeds[i];
      arr[i * 3 + 0] =
        camPos.x + ((((s.ox - camPos.x) % 60) + 90) % 60) - 30 + Math.sin(elapsedSec * 1.4 + i) * 0.9;
      arr[i * 3 + 1] = camPos.y - 6 + ((((s.oy - elapsedSec * s.spd) % 26) + 26) % 26);
      arr[i * 3 + 2] = camPos.z + ((((s.oz - camPos.z) % 60) + 90) % 60) - 30;
    }
    attr.needsUpdate = true;
  };

  return { points, update };
}

export function createSprayParticlesSystem(count = 150): {
  points: THREE.Points;
  update: (
    skierPos: THREE.Vector3 | null,
    forwardXZ: THREE.Vector2,
    lateralLean: number,
    dtSec: number,
    active: boolean,
    speedMps?: number
  ) => void;
} {
  const positions = new Float32Array(count * 3);
  const state = Array.from({ length: count }, (_, i) => ({
    x: 0,
    y: -9999,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    life: i / count,
    maxLife: 0.72
  }));

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const spriteTex = createSoftCircleTexture();
  const mat = new THREE.PointsMaterial({
    color: 0xf8fafc,
    size: 0.65,
    map: spriteTex ?? undefined,
    transparent: true,
    opacity: 0.72,
    depthWrite: false
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  const update = (
    skierPos: THREE.Vector3 | null,
    forwardXZ: THREE.Vector2,
    lateralLean: number,
    dtSec: number,
    active: boolean,
    speedMps = 8
  ) => {
    points.visible = active && skierPos !== null && speedMps > 2.0;
    if (!points.visible || !skierPos) return;
    const attr = geo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const perpX = -forwardXZ.y;
    const perpZ = forwardXZ.x;
    const side = Math.sign(lateralLean) || 1;
    const speedFactor = Math.max(0, Math.min(1, (speedMps - 2.5) / 14));
    const carveFactor = Math.max(0, Math.min(1, Math.abs(lateralLean) * 4.2));
    const intensity = Math.max(0.18, speedFactor * 0.45 + carveFactor * 0.85);

    for (let i = 0; i < count; i++) {
      const sp = state[i];
      sp.life += dtSec;
      if (sp.life >= sp.maxLife) {
        sp.life = 0;
        sp.x = skierPos.x - forwardXZ.x * 0.7 + (Math.random() - 0.5) * 0.38;
        sp.y = skierPos.y + 0.14;
        sp.z = skierPos.z - forwardXZ.y * 0.7 + (Math.random() - 0.5) * 0.38;
        const spread =
          side * (1.2 + Math.random() * 2.8) * carveFactor + (Math.random() - 0.5) * (0.7 + speedFactor * 0.7);
        const wake = 1.4 + Math.random() * (1.8 + 2.4 * speedFactor);
        sp.vx = perpX * spread - forwardXZ.x * wake;
        sp.vy = 1.0 + Math.random() * (1.2 + 2.2 * intensity);
        sp.vz = perpZ * spread - forwardXZ.y * wake;
      } else {
        sp.x += sp.vx * dtSec;
        sp.y += sp.vy * dtSec;
        sp.z += sp.vz * dtSec;
        sp.vy -= 5.8 * dtSec;
      }
      arr[i * 3 + 0] = sp.x;
      arr[i * 3 + 1] = sp.y;
      arr[i * 3 + 2] = sp.z;
    }
    attr.needsUpdate = true;
  };

  return { points, update };
}

export interface AlpineCallout {
  id: string;
  kind: 'peak' | 'lift' | 'trail';
  label: string;
  sublabel?: string;
  difficulty?: SkiRunDifficulty | null;
  x: number;
  eleM: number;
  z: number;
  priority: number;
}

export function buildAlpineCallouts(options: {
  resortName: string;
  grid: DemGrid;
  pistes: ResortPisteWay[];
  infra: ResortInfraData | null;
  tracks: SkiTrackDataset[];
  units: UnitSystem;
}): AlpineCallout[] {
  const { resortName, grid, pistes, infra, tracks, units } = options;
  const callouts: AlpineCallout[] = [];

  // 1. Summit Peak callout (highest point across pistes/tracks, or core DEM fallback)
  let peakEleM = -Infinity;
  let peakX = 0;
  let peakZ = 0;
  for (const trk of tracks) {
    for (const pt of trk.points || []) {
      const [x, z] = latLonToLocalXZ(grid.origin, pt[0], pt[1]);
      const e = sampleElevation(grid, x, z);
      if (e > peakEleM) {
        peakEleM = e;
        peakX = x;
        peakZ = z;
      }
    }
  }
  for (const p of pistes) {
    for (const [lat, lon] of p.coords) {
      const [x, z] = latLonToLocalXZ(grid.origin, lat, lon);
      const e = sampleElevation(grid, x, z);
      if (e > peakEleM) {
        peakEleM = e;
        peakX = x;
        peakZ = z;
      }
    }
  }
  if (!Number.isFinite(peakEleM)) {
    const coreMinX = grid.minX + grid.widthM * 0.2;
    const coreMaxX = grid.maxX - grid.widthM * 0.2;
    const coreMinZ = grid.minZ + grid.depthM * 0.2;
    const coreMaxZ = grid.maxZ - grid.depthM * 0.2;
    for (let z = coreMinZ; z <= coreMaxZ; z += Math.max(40, grid.depthM / 25)) {
      for (let x = coreMinX; x <= coreMaxX; x += Math.max(40, grid.widthM / 25)) {
        const e = sampleElevation(grid, x, z);
        if (e > peakEleM) {
          peakEleM = e;
          peakX = x;
          peakZ = z;
        }
      }
    }
  }
  if (Number.isFinite(peakEleM)) {
    callouts.push({
      id: 'peak-summit',
      kind: 'peak',
      label: `${resortName} Summit`,
      sublabel: formatAltitude(peakEleM, units),
      x: peakX,
      eleM: peakEleM,
      z: peakZ,
      priority: 3
    });
  }

  // 2. Named Lifts (up to 12, skipping unnamed and surface carpets)
  const seenLiftNames = new Set<string>();
  const liftPositions: Array<[number, number]> = [];
  for (const lift of infra?.lifts ?? []) {
    if (callouts.filter((c) => c.kind === 'lift').length >= 12) break;
    const name = (lift.name || '').trim();
    const type = (lift.type || '').toLowerCase();
    if (!name || type === 'magic_carpet' || lift.coords.length < 2) continue;
    const norm = name.toLowerCase();
    if (seenLiftNames.has(norm)) continue;

    const first = lift.coords[0];
    const last = lift.coords[lift.coords.length - 1];
    const [fx, fz] = latLonToLocalXZ(grid.origin, first[0], first[1]);
    const [lx, lz] = latLonToLocalXZ(grid.origin, last[0], last[1]);
    const fe = sampleElevation(grid, fx, fz);
    const le = sampleElevation(grid, lx, lz);
    const useLast = le >= fe;
    const ax = useLast ? lx : fx;
    const az = useLast ? lz : fz;
    const ae = useLast ? le : fe;

    if (liftPositions.some(([px, pz]) => Math.hypot(px - ax, pz - az) < 120)) continue;
    seenLiftNames.add(norm);
    liftPositions.push([ax, az]);
    callouts.push({
      id: `lift-${norm}`,
      kind: 'lift',
      label: name,
      x: ax,
      eleM: ae,
      z: az,
      priority: 2
    });
  }

  // 3. Major Named Trails (up to 18, deduplicated & spaced >= 170 m apart)
  const seenTrailNames = new Set<string>();
  const trailPositions: Array<[number, number]> = [];
  for (const p of pistes) {
    if (trailPositions.length >= 18) break;
    if (p.isArea || p.coords.length < 3 || !p.name) continue;
    const name = p.name.trim();
    const norm = name.toLowerCase();
    if (seenTrailNames.has(norm)) continue;

    const midPt = p.coords[Math.floor(p.coords.length * 0.35)];
    const [tx, tz] = latLonToLocalXZ(grid.origin, midPt[0], midPt[1]);
    if (tx < grid.minX + 80 || tx > grid.maxX - 80 || tz < grid.minZ + 80 || tz > grid.maxZ - 80) {
      continue;
    }
    if (trailPositions.some(([px, pz]) => Math.hypot(px - tx, pz - tz) < 170)) continue;
    seenTrailNames.add(norm);
    trailPositions.push([tx, tz]);
    callouts.push({
      id: `trail-${norm}`,
      kind: 'trail',
      label: name,
      difficulty: p.difficulty,
      x: tx,
      eleM: sampleElevation(grid, tx, tz),
      z: tz,
      priority: 1
    });
  }

  return callouts;
}

export function disposeObject3D(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const ptMat = m as THREE.PointsMaterial;
        if (ptMat.map) ptMat.map.dispose();
        m.dispose();
      }
    }
  });
}
