import * as THREE from 'three';
import {
  ColorMode,
  ResortInfraData,
  ResortLiftWay,
  ResortPisteWay,
  SkiRunSegment,
  SkiTrackDataset
} from '../types/gpx';
import { getPointColor } from './resorts';
import {
  DemGrid,
  TreeChunk,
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

      void main() {
        vec3 rd = normalize(vDir);
        vec3 sunD = normalize(uSunDir);
        float elev = clamp(rd.y + 0.06, 0.0, 1.0);
        vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(max(elev, 1e-4), 0.58));

        float sunDot = max(dot(rd, sunD), 0.0);
        sky += uSunColor * pow(max(sunDot, 1e-4), 14.0) * 0.25;
        sky += uSunColor * pow(max(sunDot, 1e-4), 260.0) * 0.90;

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
  shadowSystem?: AlpineShadowSystem;
}): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  splatTexture: THREE.DataTexture;
} {
  const { grid, splatData, splatSize, preset, exaggeration, shadowSystem } = options;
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

        // Fine fractal terrain detail on ridges
        float fineX = (noise2(vWorldPos.xz * 0.055) - 0.5) * 0.14;
        float fineZ = (noise2(vWorldPos.xz * 0.055 + vec2(11.3, 4.1)) - 0.5) * 0.14;

        vec3 microN = normalize(N + vec3(
          trailPerp.x * cordDeriv + bumpX + fineX,
          0.0,
          trailPerp.y * cordDeriv + bumpZ + fineZ
        ));

        // Exposed granite/shale rock on steep cliffs
        float rockMask = smoothstep(0.77, 0.58, N.y);
        float strata = noise2(vec2(vWorldPos.x * 0.16, vEleM * 0.35 + vWorldPos.z * 0.08));
        vec3 rockCol = mix(vec3(0.18, 0.21, 0.26), vec3(0.37, 0.40, 0.46), strata);

        // Snow albedo (groomed corduroy vs choppy off-piste)
        float snowGrain = noise2(vWorldPos.xz * 0.65);
        vec3 groomedCol = mix(vec3(0.86, 0.91, 0.97), vec3(0.97, 0.99, 1.00), 0.5 + 0.5 * cordWave * cordFade);
        vec3 offPisteCol = mix(vec3(0.83, 0.88, 0.95), vec3(0.94, 0.97, 1.00), snowGrain);
        vec3 snowCol = mix(offPisteCol, groomedCol, groomedMask);
        vec3 albedo = mix(snowCol, rockCol, rockMask);

        // Distant forest canopy ground fill so far mountain flanks read densely wooded
        float distForestBlend = smoothstep(130.0, 520.0, dist);
        float canopyMottle = noise2(vWorldPos.xz * 0.14);
        vec3 distantForestCol = mix(vec3(0.07, 0.16, 0.12), vec3(0.56, 0.66, 0.75), canopyMottle * 0.50);
        albedo = mix(
          albedo,
          distantForestCol,
          smoothstep(0.24, 0.78, canopyHere) * distForestBlend * 0.72 * (1.0 - rockMask)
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
        float forestAO = 1.0 - 0.34 * smoothstep(0.25, 0.85, canopyHere) * (1.0 - rockMask);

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
        float fogAmt = 1.0 - exp(-pow(max(dist * uFogDensity, 1e-4), 1.38));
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

function buildFeatheryConiferGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const meta: number[] = []; // part (0=bark, 2=feathery bough), radial01, height01
  const idx: number[] = [];
  const MAX_H = 9.2;

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    partVal: number,
    rA: number,
    rB: number,
    rC: number
  ) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nLen = Math.hypot(nx, ny, nz) || 1.0;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    const base = pos.length / 3;
    const pts = [a, b, c];
    const uvsArr = [uvA, uvB, uvC];
    const rads = [rA, rB, rC];
    for (let k = 0; k < 3; k++) {
      const p = pts[k];
      pos.push(p[0], p[1], p[2]);
      norm.push(nx, ny, nz);
      uvs.push(uvsArr[k][0], uvsArr[k][1]);
      meta.push(partVal, rads[k], Math.min(1, Math.max(0, p[1] / MAX_H)));
    }
    idx.push(base, base + 1, base + 2);
  };

  // Tapered 6-sided trunk
  const trunkRings = [
    { y: 0.0, r: 0.34 },
    { y: 1.4, r: 0.23 },
    { y: 4.8, r: 0.13 },
    { y: 8.6, r: 0.04 }
  ];
  const tSegs = 6;
  for (let ri = 0; ri < trunkRings.length - 1; ri++) {
    const r0 = trunkRings[ri];
    const r1 = trunkRings[ri + 1];
    for (let s = 0; s < tSegs; s++) {
      const a0 = (s / tSegs) * Math.PI * 2;
      const a1 = ((s + 1) / tSegs) * Math.PI * 2;
      const p00: [number, number, number] = [Math.cos(a0) * r0.r, r0.y, Math.sin(a0) * r0.r];
      const p10: [number, number, number] = [Math.cos(a1) * r0.r, r0.y, Math.sin(a1) * r0.r];
      const p01: [number, number, number] = [Math.cos(a0) * r1.r, r1.y, Math.sin(a0) * r1.r];
      const p11: [number, number, number] = [Math.cos(a1) * r1.r, r1.y, Math.sin(a1) * r1.r];
      pushTri(p00, p01, p10, [0.5, 0.1], [0.5, 0.2], [0.5, 0.1], 0, 0, 0, 0);
      pushTri(p10, p01, p11, [0.5, 0.1], [0.5, 0.2], [0.5, 0.2], 0, 0, 0, 0);
    }
  }

  const rotY = (p: [number, number, number], c: number, s: number): [number, number, number] => [
    p[0] * c - p[2] * s,
    p[1],
    p[0] * s + p[2] * c
  ];

  // 7 staggered whorls of bent 3D bough cards + crossed vertical cards (low skirt seals eye level)
  const numTiers = 7;
  const tierFronds = [6, 6, 5, 5, 5, 4, 4];
  for (let tier = 0; tier < numTiers; tier++) {
    const t = tier / (numTiers - 1);
    const yBase = 0.85 + t * 7.1;
    const rTrunk = 0.24 * (1 - t) + 0.04 * t;
    const numFronds = tierFronds[tier];
    const baseLen = (1 - t * 0.76) * 2.95;
    const droopBase = baseLen * (0.44 - 0.14 * t);

    for (let j = 0; j < numFronds; j++) {
      const yaw =
        (j / numFronds) * Math.PI * 2 +
        tier * 2.39996 +
        0.24 * Math.sin(tier * 3.1 + j * 1.7);
      const len = baseLen * (0.85 + 0.26 * Math.sin(tier * 5.3 + j * 2.9));
      const w = len * 0.72;
      const droop = droopBase * (0.85 + 0.25 * Math.cos(tier * 2.1 + j * 1.9));

      const c = Math.cos(yaw);
      const s = Math.sin(yaw);

      // Pitched 2-segment bough card (curved downward with outer tip curl)
      const rL0 = rotY([rTrunk * 0.7, yBase + 0.05, -w * 0.42], c, s);
      const rR0 = rotY([rTrunk * 0.7, yBase + 0.05, w * 0.42], c, s);
      const mL = rotY([rTrunk + len * 0.48, yBase - droop * 0.36, -w * 0.5], c, s);
      const mC = rotY([rTrunk + len * 0.48, yBase - droop * 0.22 + 0.14, 0], c, s);
      const mR = rotY([rTrunk + len * 0.48, yBase - droop * 0.36, w * 0.5], c, s);
      const tL = rotY([rTrunk + len, yBase - droop * 0.78, -w * 0.36], c, s);
      const tR = rotY([rTrunk + len, yBase - droop * 0.78, w * 0.36], c, s);

      // Inner V-roof
      pushTri(rL0, mC, mL, [0.05, 0.02], [0.5, 0.52], [0.0, 0.52], 2, 0.15, 0.55, 0.6);
      pushTri(rL0, rR0, mC, [0.05, 0.02], [0.95, 0.02], [0.5, 0.52], 2, 0.15, 0.15, 0.55);
      pushTri(rR0, mR, mC, [0.95, 0.02], [1.0, 0.52], [0.5, 0.52], 2, 0.15, 0.6, 0.55);
      // Outer drooping segment
      pushTri(mL, mC, tL, [0.0, 0.52], [0.5, 0.52], [0.12, 1.0], 2, 0.6, 0.55, 1.0);
      pushTri(mC, tR, tL, [0.5, 0.52], [0.88, 1.0], [0.12, 1.0], 2, 0.55, 1.0, 1.0);
      pushTri(mC, mR, tR, [0.5, 0.52], [1.0, 0.52], [0.88, 1.0], 2, 0.55, 0.6, 1.0);

      // Crossed tilted vertical needle card for side-profile thickness
      const vTop0 = rotY([rTrunk * 0.7, yBase + w * 0.28, 0.04], c, s);
      const vBot0 = rotY([rTrunk * 0.7, yBase - w * 0.22, -0.04], c, s);
      const vTop1 = rotY([rTrunk + len * 0.92, yBase - droop * 0.68 + w * 0.18, 0.04], c, s);
      const vBot1 = rotY([rTrunk + len * 0.92, yBase - droop * 0.68 - w * 0.18, -0.04], c, s);
      pushTri(vBot0, vTop0, vTop1, [0.08, 0.05], [0.92, 0.05], [0.85, 0.98], 2, 0.15, 0.15, 0.95);
      pushTri(vBot0, vTop1, vBot1, [0.08, 0.05], [0.85, 0.98], [0.15, 0.98], 2, 0.15, 0.95, 0.95);
    }
  }

  // Crown spire crossed cards
  for (let s = 0; s < 2; s++) {
    const ang = s * Math.PI * 0.5 + 0.3;
    const c = Math.cos(ang);
    const sn = Math.sin(ang);
    const pBL = rotY([-0.52, 7.9, 0], c, sn);
    const pBR = rotY([0.52, 7.9, 0], c, sn);
    const pTL = rotY([-0.26, MAX_H, 0], c, sn);
    const pTR = rotY([0.26, MAX_H, 0], c, sn);
    pushTri(pBL, pBR, pTR, [0.08, 0.05], [0.92, 0.05], [0.82, 0.98], 2, 0.5, 0.5, 0.9);
    pushTri(pBL, pTR, pTL, [0.08, 0.05], [0.82, 0.98], [0.18, 0.98], 2, 0.5, 0.9, 0.9);
  }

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

/**
 * 12-triangle crossed-card mid/far pine geometry (3 vertical planes at 0, 60, 120 deg)
 * with conical outward-upward normals so mid-range slopes read lush without planar seams.
 */
function buildCrossedCardConiferGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const meta: number[] = []; // part=3.0 (crossed card), radial01, height01
  const idx: number[] = [];

  const H = 9.2;
  const halfW = 2.7;

  for (let p = 0; p < 3; p++) {
    const ang = (p * Math.PI) / 3;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    const outLx = -ca * 0.78;
    const outLz = -sa * 0.78;
    const outRx = ca * 0.78;
    const outLzR = sa * 0.78;
    const nLenEdge = Math.hypot(0.78, 0.62) || 1;

    const base = pos.length / 3;
    // 6 vertices per plane: BL, BC, BR, TL, TC, TR (2 quads = 4 tris -> 12 tris total)
    const verts: Array<{
      x: number;
      y: number;
      z: number;
      nx: number;
      ny: number;
      nz: number;
      u: number;
      v: number;
      rad: number;
    }> = [
      {
        x: -ca * halfW,
        y: 0,
        z: -sa * halfW,
        nx: outLx / nLenEdge,
        ny: 0.62 / nLenEdge,
        nz: outLz / nLenEdge,
        u: 0.0,
        v: 0.0,
        rad: 0.95
      },
      { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, u: 0.5, v: 0.0, rad: 0.28 },
      {
        x: ca * halfW,
        y: 0,
        z: sa * halfW,
        nx: outRx / nLenEdge,
        ny: 0.62 / nLenEdge,
        nz: outLzR / nLenEdge,
        u: 1.0,
        v: 0.0,
        rad: 0.95
      },
      {
        x: -ca * halfW,
        y: H,
        z: -sa * halfW,
        nx: outLx / nLenEdge,
        ny: 0.62 / nLenEdge,
        nz: outLz / nLenEdge,
        u: 0.0,
        v: 1.0,
        rad: 0.95
      },
      { x: 0, y: H, z: 0, nx: 0, ny: 1, nz: 0, u: 0.5, v: 1.0, rad: 0.28 },
      {
        x: ca * halfW,
        y: H,
        z: sa * halfW,
        nx: outRx / nLenEdge,
        ny: 0.62 / nLenEdge,
        nz: outLzR / nLenEdge,
        u: 1.0,
        v: 1.0,
        rad: 0.95
      }
    ];

    for (const vtx of verts) {
      pos.push(vtx.x, vtx.y, vtx.z);
      norm.push(vtx.nx, vtx.ny, vtx.nz);
      uvs.push(vtx.u, vtx.v);
      meta.push(3.0, vtx.rad, vtx.y / H);
    }

    // Left quad (BL, BC, TC, TL) + Right quad (BC, BR, TR, TC)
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
      float widthMul = 0.90 + 0.22 * fract(iSeed * 3.71);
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
        float wrapAmt = vMeta.x > 2.5 ? 0.46 : 0.36;
        float diff = clamp((NdotL + wrapAmt) / (1.0 + wrapAmt), 0.0, 1.0);
        float coreAO = vMeta.x < 0.5 ? 0.55 : mix(0.30, 1.0, smoothstep(0.05, 0.85, vMeta.y));
        float skirtAO = mix(0.48, 1.0, vMeta.z);
        float ao = coreAO * skirtAO;

        float rim = pow(max(dot(V, -L), 1e-4), 3.0) * vMeta.y * (1.0 - snowWeight * 0.6) * 0.30;
        vec3 direct = uSunColor * (diff * (0.72 + 0.28 * vMeta.y) + rim);
        vec3 skyFill = mix(uShadowTint, uAmbientColor, 0.5 + 0.5 * N.y);
        vec3 color = albedo * (direct + skyFill * 0.88) * ao;

        color = acesToneMap(color * 0.95);

        float fogAmt = 1.0 - exp(-pow(max(dist * uFogDensity, 1e-4), 1.38));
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
      uCardMap: { value: cardTexture }
    },
    vertexShader: treeVertexShader,
    fragmentShader: `
      in vec2 vUv;
      in vec3 vMeta;
      out vec4 outColor;
      uniform sampler2D uBranchMap;
      uniform sampler2D uCardMap;
      void main() {
        if (vMeta.x > 2.5) {
          if (texture(uCardMap, vUv).a < 0.38) discard;
        } else if (vMeta.x > 1.5 && texture(uBranchMap, vUv).a < 0.42) {
          discard;
        }
        outColor = vec4(0.0);
      }
    `
  });

  const lod0BaseGeo = buildFeatheryConiferGeometry();
  const lod1BaseGeo = buildCrossedCardConiferGeometry();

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

  interface ChunkEntry {
    chunk: TreeChunk;
    total: number;
    geo0: THREE.BufferGeometry;
    geo1: THREE.BufferGeometry;
    lod0Mesh: THREE.InstancedMesh;
    lod1Mesh: THREE.InstancedMesh;
    box: THREE.Box3;
  }

  const entries: ChunkEntry[] = [];
  const dummy = new THREE.Object3D();
  let totalTrees = 0;

  for (const chunk of chunks) {
    const n = chunk.trees.length;
    if (n === 0) continue;
    totalTrees += n;

    const seeds = new Float32Array(n);
    for (let i = 0; i < n; i++) seeds[i] = chunk.trees[i].seed;
    const seedAttr = new THREE.InstancedBufferAttribute(seeds, 1);

    const geo0 = makeChunkGeo(lod0BaseGeo, seedAttr);
    const geo1 = makeChunkGeo(lod1BaseGeo, seedAttr);

    const lod0Mesh = new THREE.InstancedMesh(geo0, material, n);
    const lod1Mesh = new THREE.InstancedMesh(geo1, material, n);
    lod0Mesh.frustumCulled = false;
    lod1Mesh.frustumCulled = false;

    for (let i = 0; i < n; i++) {
      const t = chunk.trees[i];
      const hScale = t.scale;
      const wScale = t.widthScale ?? t.scale;
      dummy.position.set(t.x, (t.y - minEleM) * exaggeration, t.z);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(wScale, hScale, wScale);
      dummy.updateMatrix();
      lod0Mesh.setMatrixAt(i, dummy.matrix);
    }
    lod0Mesh.instanceMatrix.needsUpdate = true;
    // Share instance transform buffer between LOD 0 hero mesh and LOD 1 crossed-card mesh
    lod1Mesh.instanceMatrix = lod0Mesh.instanceMatrix;
    lod1Mesh.visible = false;

    group.add(lod0Mesh);
    group.add(lod1Mesh);

    const box = new THREE.Box3(
      new THREE.Vector3(
        chunk.cx - chunk.halfX - 6,
        (chunk.minY - minEleM) * exaggeration - 2,
        chunk.cz - chunk.halfZ - 6
      ),
      new THREE.Vector3(
        chunk.cx + chunk.halfX + 6,
        (chunk.maxY - minEleM) * exaggeration + 34,
        chunk.cz + chunk.halfZ + 6
      )
    );

    entries.push({ chunk, total: n, geo0, geo1, lod0Mesh, lod1Mesh, box });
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
      if (d < 220) {
        e.lod0Mesh.visible = true;
        e.lod0Mesh.count = e.total;
        e.lod1Mesh.visible = false;
      } else if (d < 1100) {
        e.lod0Mesh.visible = false;
        e.lod1Mesh.visible = true;
        e.lod1Mesh.count = e.total;
      } else {
        e.lod0Mesh.visible = false;
        e.lod1Mesh.visible = true;
        e.lod1Mesh.count = Math.max(1, Math.floor(e.total * 0.42));
      }
    }
  };

  const prepareShadowPass = (shadowFrustum: THREE.Frustum) => {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (shadowFrustum.intersectsBox(e.box)) {
        e.lod0Mesh.visible = true;
        e.lod0Mesh.count = e.total;
        e.lod0Mesh.material = shadowMaterial;
        e.lod1Mesh.visible = false;
      } else {
        e.lod0Mesh.visible = false;
        e.lod1Mesh.visible = false;
      }
    }
  };

  const restoreMainPass = () => {
    for (let i = 0; i < entries.length; i++) {
      entries[i].lod0Mesh.material = material;
    }
  };

  const updateExaggeration = (exag: number) => {
    const mat4 = new THREE.Matrix4();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const { trees } = e.chunk;
      for (let k = 0; k < trees.length; k++) {
        e.lod0Mesh.getMatrixAt(k, mat4);
        mat4.elements[13] = (trees[k].y - minEleM) * exag;
        e.lod0Mesh.setMatrixAt(k, mat4);
      }
      e.lod0Mesh.instanceMatrix.needsUpdate = true;
      e.box.min.y = (e.chunk.minY - minEleM) * exag - 2;
      e.box.max.y = (e.chunk.maxY - minEleM) * exag + 34;
    }
  };

  const dispose = () => {
    branchTexture?.dispose();
    cardTexture?.dispose();
    material.dispose();
    shadowMaterial.dispose();
    lod0BaseGeo.dispose();
    lod1BaseGeo.dispose();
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
  pathPts: THREE.Vector3[];
  cumLen: number[];
  totalLen: number;
  offsetDist: number;
  speedMps: number;
}

export function createChairliftSystem(options: {
  grid: DemGrid;
  infra: ResortInfraData | null;
  tracks: SkiTrackDataset[];
  exaggeration: number;
}): {
  group: THREE.Group;
  updateAnimation: (elapsedSec: number) => void;
} {
  const { grid, infra, tracks, exaggeration } = options;
  const group = new THREE.Group();

  let lifts: ResortLiftWay[] = infra?.lifts ?? [];
  if (lifts.length === 0) {
    // Graceful fallback: synthesize lift lines from long GPX chairlift segments
    const seenStarts: Array<[number, number]> = [];
    for (const trk of tracks) {
      const pts = trk.points || [];
      let seg: [number, number][] = [];
      const flushSeg = () => {
        if (seg.length >= 8) {
          const s = seg[0];
          const e = seg[seg.length - 1];
          const dup = seenStarts.some(
            (p) => Math.abs(p[0] - s[0]) < 0.0012 && Math.abs(p[1] - s[1]) < 0.0012
          );
          if (!dup) {
            seenStarts.push(s);
            lifts.push({ name: 'Chairlift', type: 'chair_lift', coords: [s, e] });
          }
        }
        seg = [];
      };
      for (const pt of pts) {
        if (pt[4] === 2) seg.push([pt[0], pt[1]]);
        else flushSeg();
      }
      flushSeg();
    }
  }

  if (lifts.length === 0) {
    return { group, updateAnimation: () => {} };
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
    metalness: 0.3
  });

  const pylonGeo = new THREE.CylinderGeometry(0.28, 0.46, 1, 6);
  const armGeo = new THREE.BoxGeometry(4.6, 0.28, 0.34);

  const chairSpecs: AnimatedChairSpec[] = [];

  for (const lift of lifts) {
    if (lift.coords.length < 2) continue;
    const rawPts: THREE.Vector3[] = lift.coords.map(([lat, lon]) => {
      const [x, z] = latLonToLocalXZ(grid.origin, lat, lon);
      const y = (sampleElevation(grid, x, z) - grid.minEleM) * exaggeration;
      return new THREE.Vector3(x, y, z);
    });

    // Sample pylons every ~85 m along lift line
    const pylonPts: THREE.Vector3[] = [rawPts[0].clone()];
    let acc = 0;
    for (let i = 1; i < rawPts.length; i++) {
      const d = rawPts[i - 1].distanceTo(rawPts[i]);
      acc += d;
      if (acc >= 85 || i === rawPts.length - 1) {
        pylonPts.push(rawPts[i].clone());
        acc = 0;
      }
    }
    if (pylonPts.length < 2) continue;

    const cableLeftPts: THREE.Vector3[] = [];
    const cableRightPts: THREE.Vector3[] = [];
    const towerHeight = 10.5;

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

    const registerHaulLoop = (pts: THREE.Vector3[], reverse: boolean) => {
      const ordered = reverse ? [...pts].reverse() : pts;
      const cumLen: number[] = [0];
      let total = 0;
      for (let i = 1; i < ordered.length; i++) {
        total += ordered[i - 1].distanceTo(ordered[i]);
        cumLen.push(total);
      }
      if (total < 30) return;
      const spacingM = 55;
      const count = Math.max(2, Math.floor(total / spacingM));
      for (let c = 0; c < count; c++) {
        chairSpecs.push({
          pathPts: ordered,
          cumLen,
          totalLen: total,
          offsetDist: (c / count) * total,
          speedMps: 4.5
        });
      }
    };

    registerHaulLoop(cableLeftPts, false);
    registerHaulLoop(cableRightPts, true);
  }

  let chairsMesh: THREE.InstancedMesh | null = null;
  if (chairSpecs.length > 0) {
    // Simple 3D chair silhouette (hanger + bench)
    const chairGeo = new THREE.BoxGeometry(1.7, 2.2, 0.65);
    chairGeo.translate(0, -1.25, 0);
    chairsMesh = new THREE.InstancedMesh(chairGeo, chairMat, chairSpecs.length);
    chairsMesh.frustumCulled = false;
    group.add(chairsMesh);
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

  const updateAnimation = (elapsedSec: number) => {
    if (!chairsMesh) return;
    for (let i = 0; i < chairSpecs.length; i++) {
      const spec = chairSpecs[i];
      const d = spec.offsetDist + elapsedSec * spec.speedMps;
      samplePath(spec, d, pos);
      samplePath(spec, d + 2.0, nextPos);
      dummy.position.copy(pos);
      dummy.rotation.set(0, Math.atan2(nextPos.x - pos.x, nextPos.z - pos.z), 0);
      dummy.updateMatrix();
      chairsMesh.setMatrixAt(i, dummy.matrix);
    }
    chairsMesh.instanceMatrix.needsUpdate = true;
  };

  updateAnimation(0);
  return { group, updateAnimation };
}

export function createBuildingsMesh(options: {
  grid: DemGrid;
  infra: ResortInfraData | null;
  exaggeration: number;
}): THREE.Group {
  const { grid, infra, exaggeration } = options;
  const group = new THREE.Group();
  if (!infra || infra.buildings.length === 0) return group;

  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.85,
    metalness: 0.08
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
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
    const cx = sumX / ptsXZ.length;
    const cz = sumZ / ptsXZ.length;
    if (cx < grid.minX || cx > grid.maxX || cz < grid.minZ || cz > grid.maxZ) continue;

    const baseY = (sampleElevation(grid, cx, cz) - grid.minEleM) * exaggeration;
    const w = Math.max(4, Math.min(85, maxX - minX));
    const d = Math.max(4, Math.min(85, maxZ - minZ));
    const h = b.heightM;

    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    wall.position.set(cx, baseY + h * 0.5 - 0.5, cz);
    group.add(wall);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 1.4, d + 1.2), roofMat);
    roof.position.set(cx, baseY + h + 0.1, cz);
    group.add(roof);
  }

  return group;
}

export function createTrackRibbons(options: {
  grid: DemGrid;
  tracks: SkiTrackDataset[];
  selectedTrack: SkiTrackDataset | null;
  selectedRun: SkiRunSegment | null;
  colorMode: ColorMode;
  hideChairlifts: boolean;
  exaggeration: number;
}): THREE.Group {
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
  if (tracks.length === 0) return group;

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

  if (ribbonPos.length > 0) {
    const shGeo = new THREE.BufferGeometry();
    shGeo.setAttribute('position', new THREE.Float32BufferAttribute(shadowPos, 3));
    shGeo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(shadowAlpha, 1));
    shGeo.setIndex(shadowIdx);
    const shMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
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
        out vec4 outColor;
        void main() {
          outColor = vec4(0.06, 0.12, 0.22, vAlpha);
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
    const rMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexColors: true,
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
        out vec4 outColor;
        void main() {
          outColor = vec4(vCol * 1.15, vAlpha);
        }
      `
    });
    const rMesh = new THREE.Mesh(rGeo, rMat);
    rMesh.frustumCulled = false;
    group.add(rMesh);
  }

  return group;
}

export type AlpineRiderType = 'snowboarder' | 'skier';

export interface AnimatedSnowboarder {
  group: THREE.Group;
  updatePose: (lean: number, speedMps: number, elapsedSec: number, isLift: boolean) => void;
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

  const updatePose = (lean: number, speedMps: number, elapsedSec: number, isLift: boolean) => {
    const active = !isLift && speedMps > 1.5;
    const bounce = active ? Math.sin(elapsedSec * 5.2) * 0.035 : 0;
    const crouch = active ? 0.05 + Math.min(0.08, Math.abs(lean) * 0.25) : 0;
    hipsGroup.position.y = 0.8 - crouch + bounce;

    // Counter-rotate & balance torso into heel/toe carves
    upperBody.rotation.y = -0.88 + lean * 0.55;
    upperBody.rotation.z = -lean * 0.45;
    frontArm.rotation.z = 0.82 + lean * 0.65 + bounce * 1.4;
    backArm.rotation.z = -0.86 + lean * 0.65 - bounce * 1.4;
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
  const indices: number[] = [];
  for (let i = 0; i < maxPoints - 1; i++) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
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
      void main() {
        vAlpha = aAlpha;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      in float vAlpha;
      out vec4 outColor;
      void main() {
        outColor = vec4(0.18, 0.34, 0.54, vAlpha);
      }
    `
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;

  const history: THREE.Vector3[] = [];
  const halfW = 0.19;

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

export function createSprayParticlesSystem(count = 80): {
  points: THREE.Points;
  update: (
    skierPos: THREE.Vector3 | null,
    forwardXZ: THREE.Vector2,
    lateralLean: number,
    dtSec: number,
    active: boolean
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
    size: 0.6,
    map: spriteTex ?? undefined,
    transparent: true,
    opacity: 0.7,
    depthWrite: false
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  const update = (
    skierPos: THREE.Vector3 | null,
    forwardXZ: THREE.Vector2,
    lateralLean: number,
    dtSec: number,
    active: boolean
  ) => {
    points.visible = active && skierPos !== null;
    if (!points.visible || !skierPos) return;
    const attr = geo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const perpX = -forwardXZ.y;
    const perpZ = forwardXZ.x;
    const side = Math.sign(lateralLean) || 1;
    const intensity = Math.min(1, Math.abs(lateralLean) * 3.5);

    for (let i = 0; i < count; i++) {
      const sp = state[i];
      sp.life += dtSec;
      if (sp.life >= sp.maxLife) {
        sp.life = 0;
        sp.x = skierPos.x - forwardXZ.x * 0.7 + (Math.random() - 0.5) * 0.35;
        sp.y = skierPos.y + 0.16;
        sp.z = skierPos.z - forwardXZ.y * 0.7 + (Math.random() - 0.5) * 0.35;
        const spread = side * (1.2 + Math.random() * 2.2) * intensity + (Math.random() - 0.5) * 0.8;
        sp.vx = perpX * spread - forwardXZ.x * (1.5 + Math.random() * 2.0);
        sp.vy = 1.4 + Math.random() * 2.0 * intensity;
        sp.vz = perpZ * spread - forwardXZ.y * (1.5 + Math.random() * 2.0);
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
