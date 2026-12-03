import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ColorMode,
  CompactPoint,
  MapLayerId,
  MapViewMode,
  ResortCluster,
  ResortInfraData,
  ResortPisteWay,
  SkiRunSegment,
  SkiTrackDataset,
  UnitSystem
} from '../types/gpx';
import {
  formatAltitude,
  formatSpeed,
  getWhistlerSpeedColor
} from '../utils/resorts';
import { bearingToCompass } from '../utils/povReplay';
import { TrackPlaybackController } from '../hooks/useTrackPlayback';
import { MapOverlayControls } from './MapOverlayControls';
import {
  ChunkedForestResult,
  DemGrid,
  buildResortMasks,
  createGeoOrigin,
  generateChunkedTreePlacements,
  latLonToLocalXZ,
  loadResortCanopyMap,
  loadResortDemGrid,
  sampleElevation
} from '../utils/alpineTerrain';
import {
  ALPINE_LIGHTING_PRESETS,
  AlpineLightingPresetId,
  AlpineRiderType,
  AlpineShadowSystem,
  AnimatedSnowboarder,
  ChunkedConiferForest,
  createAlpineShadowSystem,
  createBuildingsMesh,
  createCarvedTrailSystem,
  createChairliftSystem,
  createChaseSkierMesh,
  createChaseSnowboarderMesh,
  createChunkedConiferForest,
  createSkyDome,
  createSnowFlurriesSystem,
  createSprayParticlesSystem,
  createTerrainMesh,
  createTrackRibbons,
  createTrailPropsSystem,
  disposeObject3D
} from '../utils/alpineSceneBuilder';

interface Alpine3DCanvasProps {
  clusters: ResortCluster[];
  visibleTracks: SkiTrackDataset[];
  selectedResort: ResortCluster | null;
  selectedTrack: SkiTrackDataset | null;
  selectedRun: SkiRunSegment | null;
  onSelectResort: (resortId: string | null) => void;
  onSelectTrack: (trackId: string | null) => void;
  mapViewMode: MapViewMode;
  onChangeMapViewMode: (mode: MapViewMode) => void;
  colorMode: ColorMode;
  onChangeColorMode: (mode: ColorMode) => void;
  mapLayer: MapLayerId;
  onChangeMapLayer: (layer: MapLayerId) => void;
  showPisteOverlay: boolean;
  onTogglePisteOverlay: () => void;
  hideChairlifts: boolean;
  onToggleChairlifts: () => void;
  hoveredPoint: CompactPoint | null;
  playback: TrackPlaybackController;
  units: UnitSystem;
  isLoadingGeometry: boolean;
}

interface LoadedAlpineWorld {
  resortId: string;
  grid: DemGrid;
  pistes: ResortPisteWay[];
  infra: ResortInfraData | null;
  splatData: Uint8Array;
  splatSize: number;
  forestData: ChunkedForestResult;
  hasRealChm: boolean;
}

export const Alpine3DCanvas: React.FC<Alpine3DCanvasProps> = ({
  clusters,
  selectedResort,
  selectedTrack,
  selectedRun,
  mapViewMode,
  onChangeMapViewMode,
  colorMode,
  onChangeColorMode,
  mapLayer,
  onChangeMapLayer,
  showPisteOverlay,
  onTogglePisteOverlay,
  hideChairlifts,
  onToggleChairlifts,
  hoveredPoint,
  playback,
  units,
  isLoadingGeometry
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [buildStatus, setBuildStatus] = useState<string | null>(null);
  const [terrainExaggeration, setTerrainExaggeration] = useState<number>(1.35);
  const [lightingPreset, setLightingPreset] = useState<AlpineLightingPresetId>('tactical');
  const [riderType, setRiderType] = useState<AlpineRiderType>('snowboarder');
  const [showFlurries, setShowFlurries] = useState<boolean>(true);
  const [loadedWorld, setLoadedWorld] = useState<LoadedAlpineWorld | null>(null);

  const activeResort = useMemo(
    () => selectedResort || clusters.find((c) => c.resortId === 'hunter') || clusters[0] || null,
    [selectedResort, clusters]
  );

  const tracksInResort = useMemo(() => {
    if (!activeResort) return [];
    if (selectedTrack && selectedTrack.resortId === activeResort.resortId) {
      return [selectedTrack];
    }
    return activeResort.tracks;
  }, [activeResort, selectedTrack]);

  // Refs synced for the 60 FPS WebGL animation loop
  const playbackRef = useRef(playback);
  playbackRef.current = playback;
  const hoveredRef = useRef(hoveredPoint);
  hoveredRef.current = hoveredPoint;
  const exagRef = useRef(terrainExaggeration);
  exagRef.current = terrainExaggeration;
  const flurriesFlagRef = useRef(showFlurries);
  flurriesFlagRef.current = showFlurries;
  const riderTypeRef = useRef<AlpineRiderType>(riderType);
  riderTypeRef.current = riderType;
  const lightingRef = useRef<AlpineLightingPresetId>(lightingPreset);
  lightingRef.current = lightingPreset;
  const worldRef = useRef<LoadedAlpineWorld | null>(null);
  worldRef.current = loadedWorld;

  // Three.js scene handle refs
  const threeRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    hemiLight: THREE.HemisphereLight;
    dirLight: THREE.DirectionalLight;
    shadowSystem: AlpineShadowSystem;
    sky: ReturnType<typeof createSkyDome> | null;
    terrain: ReturnType<typeof createTerrainMesh> | null;
    forest: ChunkedConiferForest | null;
    infraGroup: THREE.Group;
    tracksGroup: THREE.Group;
    riderGroup: THREE.Group;
    snowboarder: AnimatedSnowboarder;
    skierMesh: THREE.Group;
    carvedTrail: ReturnType<typeof createCarvedTrailSystem>;
    beaconMesh: THREE.Mesh;
    updateChairlifts: (elapsedSec: number) => void;
    flurries: ReturnType<typeof createSnowFlurriesSystem>;
    spray: ReturnType<typeof createSprayParticlesSystem>;
    camTween: {
      active: boolean;
      goalPos: THREE.Vector3;
      goalTarget: THREE.Vector3;
    };
  } | null>(null);

  // 1. Initialize Three.js WebGLRenderer, Camera, Controls & Animation Loop
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance'
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'Unable to initialize Three.js WebGL.');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      48,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      1.0,
      25000
    );
    camera.position.set(0, 750, 1400);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minDistance = 20;
    controls.maxDistance = 6800;

    const preset = ALPINE_LIGHTING_PRESETS[lightingPreset];
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x334155, 1.0);
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.25);
    dirLight.position.copy(preset.sunDir).multiplyScalar(1000);
    scene.add(hemiLight);
    scene.add(dirLight);

    const shadowSystem = createAlpineShadowSystem(2048);

    const sky = createSkyDome(preset);
    scene.add(sky.mesh);

    const infraGroup = new THREE.Group();
    const tracksGroup = new THREE.Group();
    scene.add(infraGroup);
    scene.add(tracksGroup);

    const riderGroup = new THREE.Group();
    const snowboarder = createChaseSnowboarderMesh();
    const skierMesh = createChaseSkierMesh();
    skierMesh.visible = false;
    riderGroup.add(snowboarder.group);
    riderGroup.add(skierMesh);
    riderGroup.visible = false;
    scene.add(riderGroup);

    const carvedTrail = createCarvedTrailSystem(115);
    scene.add(carvedTrail.mesh);

    const beaconMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.5, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    beaconMesh.visible = false;
    scene.add(beaconMesh);

    const flurries = createSnowFlurriesSystem(420);
    scene.add(flurries.points);

    const spray = createSprayParticlesSystem(80);
    scene.add(spray.points);

    const camTween = {
      active: false,
      goalPos: new THREE.Vector3(),
      goalTarget: new THREE.Vector3()
    };

    const handleControlStart = () => {
      camTween.active = false;
      if (playbackRef.current.isPovActive) {
        playbackRef.current.unlockCamera();
      }
    };
    controls.addEventListener('start', handleControlStart);

    const handleResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObs = new ResizeObserver(handleResize);
    resizeObs.observe(container);

    threeRef.current = {
      renderer,
      scene,
      camera,
      controls,
      hemiLight,
      dirLight,
      shadowSystem,
      sky,
      terrain: null,
      forest: null,
      infraGroup,
      tracksGroup,
      riderGroup,
      snowboarder,
      skierMesh,
      carvedTrail,
      beaconMesh,
      updateChairlifts: () => {},
      flurries,
      spray,
      camTween
    };

    // Smooth camera state for POV / Chase & pre-allocated frustum helpers
    const smoothPos = new THREE.Vector3();
    const smoothTarget = new THREE.Vector3();
    const camFrustum = new THREE.Frustum();
    const shadowFrustum = new THREE.Frustum();
    const projScreenMat = new THREE.Matrix4();
    let smoothInit = false;
    let smoothBank = 0;
    let prevLookDirX = 0;
    let prevLookDirZ = -1;

    let rafId = 0;
    let lastMs = performance.now();
    let elapsedSec = 0;

    const animate = (nowMs: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) / 1000));
      lastMs = nowMs;
      elapsedSec += dt;

      const ctx = threeRef.current;
      if (!ctx) return;

      if (ctx.forest) {
        ctx.forest.material.uniforms.uTime.value = elapsedSec;
      }
      ctx.updateChairlifts(elapsedSec);
      if (ctx.sky) {
        ctx.sky.mesh.position.copy(ctx.camera.position);
      }

      const world = worldRef.current;
      const pb = playbackRef.current;
      const frame = pb.playbackFrame;
      const camMode = pb.cameraMode;
      const exag = exagRef.current;

      const shadowFocus = new THREE.Vector3();
      let hasRiderFocus = false;

      if (world && frame && (camMode === 'pov' || camMode === 'chase')) {
        ctx.controls.enabled = false;
        ctx.camTween.active = false;

        const [sx, sz] = latLonToLocalXZ(world.grid.origin, frame.lat, frame.lon);
        const groundY = (sampleElevation(world.grid, sx, sz) - world.grid.minEleM) * exag;

        const [lax, laz] = latLonToLocalXZ(
          world.grid.origin,
          frame.lookAheadLat,
          frame.lookAheadLon
        );
        const laGroundY = (sampleElevation(world.grid, lax, laz) - world.grid.minEleM) * exag;

        let dirX = lax - sx;
        let dirZ = laz - sz;
        const dirLen = Math.hypot(dirX, dirZ);
        if (dirLen > 0.5) {
          dirX /= dirLen;
          dirZ /= dirLen;
        } else {
          const rad = (frame.bearingDeg * Math.PI) / 180;
          dirX = Math.sin(rad);
          dirZ = -Math.cos(rad);
        }

        // Compute subtle turn curvature for banking
        const crossTurn = prevLookDirX * dirZ - prevLookDirZ * dirX;
        prevLookDirX = dirX;
        prevLookDirZ = dirZ;
        const targetBank = Math.max(-0.28, Math.min(0.28, crossTurn * 6.5));
        smoothBank += (targetBank - smoothBank) * Math.min(1, dt * 5);

        const desiredPos = new THREE.Vector3();
        const desiredTarget = new THREE.Vector3();

        if (camMode === 'pov') {
          if (Math.abs(ctx.camera.fov - 62) > 0.2) {
            ctx.camera.fov = 62;
            ctx.camera.updateProjectionMatrix();
          }
          ctx.riderGroup.visible = false;
          ctx.carvedTrail.update(null, false, false);
          desiredPos.set(sx, groundY + 1.95, sz);
          desiredTarget.set(
            sx + dirX * 42,
            Math.max(laGroundY + 1.1, groundY - 6.0),
            sz + dirZ * 42
          );
          if (dirLen > 1) {
            desiredTarget.set(lax, laGroundY + 1.0, laz);
          }
          ctx.camera.up.set(Math.sin(smoothBank * 0.45), Math.cos(smoothBank * 0.45), 0);
        } else {
          if (Math.abs(ctx.camera.fov - 52) > 0.2) {
            ctx.camera.fov = 52;
            ctx.camera.updateProjectionMatrix();
          }
          const isBoard = riderTypeRef.current === 'snowboarder';
          ctx.snowboarder.group.visible = isBoard;
          ctx.skierMesh.visible = !isBoard;
          ctx.riderGroup.visible = true;
          ctx.riderGroup.position.set(sx, groundY, sz);
          ctx.riderGroup.rotation.set(
            0,
            Math.atan2(-dirX, -dirZ),
            -smoothBank * (isBoard ? 1.35 : 1.1)
          );
          if (isBoard) {
            ctx.snowboarder.updatePose(
              smoothBank * 1.35,
              frame.speedKmh / 3.6,
              elapsedSec,
              frame.segType === 2
            );
          }
          ctx.carvedTrail.update(
            ctx.riderGroup.position,
            frame.segType !== 2,
            false
          );

          const backDist = 11.5;
          const camX = sx - dirX * backDist;
          const camZ = sz - dirZ * backDist;
          const camGround =
            (sampleElevation(world.grid, camX, camZ) - world.grid.minEleM) * exag;
          desiredPos.set(camX, Math.max(camGround + 2.0, groundY + 4.6), camZ);
          desiredTarget.set(sx + dirX * 14, groundY + 1.3, sz + dirZ * 14);
          ctx.camera.up.set(0, 1, 0);
        }

        shadowFocus.set(sx + dirX * 32, groundY, sz + dirZ * 32);
        hasRiderFocus = true;

        if (!smoothInit) {
          smoothPos.copy(desiredPos);
          smoothTarget.copy(desiredTarget);
          smoothInit = true;
        } else {
          const alpha = 1 - Math.exp(-dt * 8.5);
          smoothPos.lerp(desiredPos, alpha);
          smoothTarget.lerp(desiredTarget, alpha);
        }

        ctx.camera.position.copy(smoothPos);
        ctx.camera.lookAt(smoothTarget);

        ctx.spray.update(
          ctx.riderGroup.position,
          new THREE.Vector2(dirX, dirZ),
          smoothBank,
          dt,
          camMode === 'chase' && pb.isPlaying && frame.segType !== 2
        );
      } else {
        smoothInit = false;
        ctx.controls.enabled = true;
        ctx.riderGroup.visible = false;
        ctx.carvedTrail.update(null, false, true);
        ctx.spray.update(null, new THREE.Vector2(0, -1), 0, dt, false);

        if (Math.abs(ctx.camera.fov - 48) > 0.2) {
          ctx.camera.fov = 48;
          ctx.camera.updateProjectionMatrix();
        }
        ctx.camera.up.set(0, 1, 0);

        if (ctx.camTween.active) {
          const alpha = 1 - Math.exp(-dt * 6.5);
          ctx.camera.position.lerp(ctx.camTween.goalPos, alpha);
          ctx.controls.target.lerp(ctx.camTween.goalTarget, alpha);
          if (
            ctx.camera.position.distanceTo(ctx.camTween.goalPos) < 1.5 &&
            ctx.controls.target.distanceTo(ctx.camTween.goalTarget) < 1.5
          ) {
            ctx.camTween.active = false;
          }
        }
        ctx.controls.update();

        // Keep orbit camera safely above terrain surface
        if (world) {
          const groundUnderCam =
            (sampleElevation(world.grid, ctx.camera.position.x, ctx.camera.position.z) -
              world.grid.minEleM) *
            exag;
          if (ctx.camera.position.y < groundUnderCam + 4) {
            ctx.camera.position.y = groundUnderCam + 4;
          }
        }
      }

      if (!hasRiderFocus) {
        shadowFocus.copy(ctx.controls.target);
      }

      // Hover / playback beacon (shown only in Free Orbit; Chase mode already shows the 3D rider)
      const activePt = frame?.compactPoint ?? hoveredRef.current;
      if (world && activePt && camMode === 'free') {
        const [bx, bz] = latLonToLocalXZ(world.grid.origin, activePt[0], activePt[1]);
        const by = (sampleElevation(world.grid, bx, bz) - world.grid.minEleM) * exag + 1.6;
        ctx.beaconMesh.position.set(bx, by, bz);
        ctx.beaconMesh.visible = true;
      } else {
        ctx.beaconMesh.visible = false;
      }

      ctx.flurries.update(ctx.camera.position, elapsedSec, flurriesFlagRef.current);

      // Hardware Shadow Map Pass (250 m bubble around rider or orbit target)
      if (ctx.terrain) {
        const activeSunDir = ALPINE_LIGHTING_PRESETS[lightingRef.current].sunDir;
        ctx.shadowSystem.update(shadowFocus, activeSunDir);
        projScreenMat.multiplyMatrices(
          ctx.shadowSystem.camera.projectionMatrix,
          ctx.shadowSystem.camera.matrixWorldInverse
        );
        shadowFrustum.setFromProjectionMatrix(projScreenMat);

        const savedSkyVis = ctx.sky ? ctx.sky.mesh.visible : false;
        const savedTerrainVis = ctx.terrain.mesh.visible;
        const savedTracksVis = ctx.tracksGroup.visible;
        const savedCarvedVis = ctx.carvedTrail.mesh.visible;
        const savedFlurriesVis = ctx.flurries.points.visible;
        const savedSprayVis = ctx.spray.points.visible;
        const savedBeaconVis = ctx.beaconMesh.visible;

        if (ctx.sky) ctx.sky.mesh.visible = false;
        ctx.terrain.mesh.visible = false;
        ctx.forest?.prepareShadowPass(shadowFrustum);
        ctx.tracksGroup.visible = false;
        ctx.carvedTrail.mesh.visible = false;
        ctx.flurries.points.visible = false;
        ctx.spray.points.visible = false;
        ctx.beaconMesh.visible = false;

        ctx.renderer.setRenderTarget(ctx.shadowSystem.renderTarget);
        ctx.renderer.clearDepth();
        ctx.renderer.render(ctx.scene, ctx.shadowSystem.camera);
        ctx.renderer.setRenderTarget(null);

        ctx.forest?.restoreMainPass();
        if (ctx.sky) ctx.sky.mesh.visible = savedSkyVis;
        ctx.terrain.mesh.visible = savedTerrainVis;
        ctx.tracksGroup.visible = savedTracksVis;
        ctx.carvedTrail.mesh.visible = savedCarvedVis;
        ctx.flurries.points.visible = savedFlurriesVis;
        ctx.spray.points.visible = savedSprayVis;
        ctx.beaconMesh.visible = savedBeaconVis;
      }

      ctx.camera.updateMatrixWorld();
      projScreenMat.multiplyMatrices(
        ctx.camera.projectionMatrix,
        ctx.camera.matrixWorldInverse
      );
      camFrustum.setFromProjectionMatrix(projScreenMat);
      ctx.forest?.updateLOD(ctx.camera.position, camFrustum);

      ctx.renderer.render(ctx.scene, ctx.camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      controls.removeEventListener('start', handleControlStart);
      controls.dispose();
      if (threeRef.current) {
        threeRef.current.shadowSystem.dispose();
        if (threeRef.current.sky) disposeObject3D(threeRef.current.sky.mesh);
        if (threeRef.current.terrain) {
          threeRef.current.terrain.splatTexture.dispose();
          disposeObject3D(threeRef.current.terrain.mesh);
        }
        if (threeRef.current.forest) {
          threeRef.current.forest.dispose();
        }
        disposeObject3D(threeRef.current.infraGroup);
        disposeObject3D(threeRef.current.tracksGroup);
        disposeObject3D(threeRef.current.riderGroup);
        disposeObject3D(threeRef.current.carvedTrail.mesh);
        disposeObject3D(threeRef.current.beaconMesh);
        disposeObject3D(threeRef.current.flurries.points);
        disposeObject3D(threeRef.current.spray.points);
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      threeRef.current = null;
    };
  }, []);

  // 2. Load DEM + OSM Pistes/Infra + Satellite Canopy whenever active resort changes
  useEffect(() => {
    if (!activeResort) {
      setLoadedWorld(null);
      return;
    }

    const abort = new AbortController();
    let cancelled = false;

    const load = async () => {
      setBuildStatus(`Loading ${activeResort.resortName} 3D terrain & forest...`);
      try {
        const [pistesResp, infraResp, canopyMap] = await Promise.all([
          fetch(`./data/pistes/${activeResort.resortId}.json`, { signal: abort.signal }).catch(
            () => null
          ),
          fetch(`./data/infra/${activeResort.resortId}.json`, { signal: abort.signal }).catch(
            () => null
          ),
          loadResortCanopyMap(activeResort.resortId, abort.signal)
        ]);

        const parseOptionalJson = async <T,>(resp: Response | null): Promise<T | null> => {
          if (!resp || !resp.ok) return null;
          const ct = resp.headers.get('content-type') || '';
          if (ct && !ct.includes('json')) return null;
          try {
            return (await resp.json()) as T;
          } catch {
            return null;
          }
        };

        const pistes = (await parseOptionalJson<ResortPisteWay[]>(pistesResp)) ?? [];
        const infra = await parseOptionalJson<ResortInfraData>(infraResp);

        if (cancelled) return;

        // Compute resort bounds including tracks + pistes
        let [[minLat, minLon], [maxLat, maxLon]] = activeResort.bounds;
        for (const p of pistes) {
          if (p.bounds[0][0] < minLat) minLat = p.bounds[0][0];
          if (p.bounds[0][1] < minLon) minLon = p.bounds[0][1];
          if (p.bounds[1][0] > maxLat) maxLat = p.bounds[1][0];
          if (p.bounds[1][1] > maxLon) maxLon = p.bounds[1][1];
        }

        const origin = createGeoOrigin(
          [
            [minLat, minLon],
            [maxLat, maxLon]
          ],
          1350
        );
        const grid = await loadResortDemGrid(origin, abort.signal);
        if (cancelled) return;

        setBuildStatus(`Generating canopy & trail textures for ${activeResort.resortName}...`);
        const masks = await buildResortMasks({
          grid,
          pistes,
          infra,
          tracks: activeResort.tracks,
          resortId: activeResort.resortId,
          canopyMap,
          signal: abort.signal
        });
        if (cancelled) return;

        const forestData = generateChunkedTreePlacements({
          grid,
          splatData: masks.splatData,
          splatSize: masks.size,
          pistes,
          tracks: activeResort.tracks,
          canopyMap
        });
        if (cancelled) return;

        setLoadedWorld({
          resortId: activeResort.resortId,
          grid,
          pistes,
          infra,
          splatData: masks.splatData,
          splatSize: masks.size,
          forestData,
          hasRealChm: Boolean(masks.hasRealChm)
        });
        setBuildStatus(null);
      } catch (err) {
        if (!cancelled) {
          setBuildStatus(null);
          setWebglError(err instanceof Error ? err.message : 'Failed to build 3D Alpine scene.');
        }
      }
    };

    load();
    return () => {
      cancelled = true;
      abort.abort();
    };
  }, [activeResort?.resortId]);

  // 3. Populate Three.js Scene when LoadedWorld is ready
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx || !loadedWorld) return;

    if (ctx.terrain) {
      ctx.scene.remove(ctx.terrain.mesh);
      ctx.terrain.splatTexture.dispose();
      disposeObject3D(ctx.terrain.mesh);
      ctx.terrain = null;
    }
    if (ctx.forest) {
      ctx.scene.remove(ctx.forest.group);
      ctx.forest.dispose();
      ctx.forest = null;
    }

    const preset = ALPINE_LIGHTING_PRESETS[lightingPreset];
    const terrain = createTerrainMesh({
      grid: loadedWorld.grid,
      splatData: loadedWorld.splatData,
      splatSize: loadedWorld.splatSize,
      preset,
      exaggeration: exagRef.current,
      shadowSystem: ctx.shadowSystem
    });
    ctx.scene.add(terrain.mesh);
    ctx.terrain = terrain;

    const forest = createChunkedConiferForest({
      chunks: loadedWorld.forestData.chunks,
      minEleM: loadedWorld.grid.minEleM,
      exaggeration: exagRef.current,
      preset
    });
    ctx.scene.add(forest.group);
    ctx.forest = forest;
  }, [loadedWorld]);

  // 4. Rebuild Infrastructure & Track Ribbons on exaggeration / track / colorMode changes
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx || !loadedWorld) return;

    if (ctx.terrain) {
      ctx.terrain.material.uniforms.uExaggeration.value = terrainExaggeration;
    }
    if (ctx.forest) {
      ctx.forest.updateExaggeration(terrainExaggeration);
    }

    while (ctx.infraGroup.children.length > 0) {
      const child = ctx.infraGroup.children[0];
      ctx.infraGroup.remove(child);
      disposeObject3D(child);
    }

    const lifts = createChairliftSystem({
      grid: loadedWorld.grid,
      infra: loadedWorld.infra,
      tracks: activeResort?.tracks ?? tracksInResort,
      exaggeration: terrainExaggeration
    });
    ctx.infraGroup.add(lifts.group);
    ctx.updateChairlifts = lifts.updateAnimation;

    const buildings = createBuildingsMesh({
      grid: loadedWorld.grid,
      infra: loadedWorld.infra,
      exaggeration: terrainExaggeration
    });
    ctx.infraGroup.add(buildings);

    const trailProps = createTrailPropsSystem({
      grid: loadedWorld.grid,
      pistes: loadedWorld.pistes,
      exaggeration: terrainExaggeration
    });
    ctx.infraGroup.add(trailProps);
  }, [loadedWorld, terrainExaggeration, activeResort?.tracks]);

  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx || !loadedWorld) return;

    while (ctx.tracksGroup.children.length > 0) {
      const child = ctx.tracksGroup.children[0];
      ctx.tracksGroup.remove(child);
      disposeObject3D(child);
    }

    const ribbons = createTrackRibbons({
      grid: loadedWorld.grid,
      tracks: tracksInResort,
      selectedTrack,
      selectedRun,
      colorMode,
      hideChairlifts,
      exaggeration: terrainExaggeration
    });
    ctx.tracksGroup.add(ribbons);
  }, [loadedWorld, tracksInResort, selectedTrack, selectedRun, colorMode, hideChairlifts, terrainExaggeration]);

  // 5. Update Lighting Preset smoothly without rebuilding geometry
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx) return;
    const p = ALPINE_LIGHTING_PRESETS[lightingPreset];
    ctx.dirLight.position.copy(p.sunDir).multiplyScalar(1000);

    if (ctx.sky) {
      ctx.sky.material.uniforms.uSkyZenith.value.copy(p.skyZenith);
      ctx.sky.material.uniforms.uSkyHorizon.value.copy(p.skyHorizon);
      ctx.sky.material.uniforms.uFogColor.value.copy(p.fogColor);
      ctx.sky.material.uniforms.uSunDir.value.copy(p.sunDir);
      ctx.sky.material.uniforms.uSunColor.value.copy(p.sunColor);
    }
    if (ctx.terrain) {
      const u = ctx.terrain.material.uniforms;
      u.uSunDir.value.copy(p.sunDir);
      u.uSunColor.value.copy(p.sunColor);
      u.uAmbientColor.value.copy(p.ambientColor);
      u.uShadowTint.value.copy(p.shadowTint);
      u.uFogColor.value.copy(p.fogColor);
      u.uFogDensity.value = p.fogDensity;
      u.uShadowStretch.value = p.shadowStretch;
      u.uSparkle.value = p.sparkle;
    }
    if (ctx.forest) {
      const u = ctx.forest.material.uniforms;
      u.uSunDir.value.copy(p.sunDir);
      u.uSunColor.value.copy(p.sunColor);
      u.uAmbientColor.value.copy(p.ambientColor);
      u.uShadowTint.value.copy(p.shadowTint);
      u.uFogColor.value.copy(p.fogColor);
      u.uFogDensity.value = p.fogDensity;
      u.uTreeDark.value.copy(p.treeDark);
      u.uTreeSnow.value.copy(p.treeSnow);
    }
  }, [lightingPreset]);

  // 6. Frame camera on selectedRun / selectedTrack / activeResort when in Free Orbit
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx || !loadedWorld) return;
    if (playbackRef.current.cameraMode !== 'free') return;

    const bounds =
      selectedRun?.bounds ?? selectedTrack?.bounds ?? activeResort?.bounds ?? null;
    if (!bounds) return;

    const [[bMinLat, bMinLon], [bMaxLat, bMaxLon]] = bounds;
    const [x0, z1] = latLonToLocalXZ(loadedWorld.grid.origin, bMinLat, bMinLon);
    const [x1, z0] = latLonToLocalXZ(loadedWorld.grid.origin, bMaxLat, bMaxLon);
    const cx = (x0 + x1) * 0.5;
    const cz = (z0 + z1) * 0.5;
    const span = Math.max(260, Math.hypot(x1 - x0, z1 - z0));
    const groundY =
      (sampleElevation(loadedWorld.grid, cx, cz) - loadedWorld.grid.minEleM) *
      terrainExaggeration;

    ctx.camTween.goalTarget.set(cx, groundY + 18, cz);
    ctx.camTween.goalPos.set(
      cx + span * 0.28,
      groundY + span * 0.45 + 90,
      cz + span * 0.72
    );
    ctx.camTween.active = true;
  }, [loadedWorld, activeResort?.resortId, selectedTrack?.id, selectedRun?.runNumber, terrainExaggeration]);

  // 7. Keyboard shortcuts during active 3D POV replay
  useEffect(() => {
    if (!playback.isPovActive) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.code === 'Escape') {
        e.preventDefault();
        playbackRef.current.exitPovReplay();
      } else if (e.code === 'Space') {
        e.preventDefault();
        playbackRef.current.togglePlay();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        const nextMode = playbackRef.current.cameraMode === 'pov' ? 'chase' : 'pov';
        playbackRef.current.setCameraMode(nextMode);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [playback.isPovActive]);

  const handleCameraPreset = (preset: 'tilt' | 'top' | 'north') => {
    const ctx = threeRef.current;
    if (!ctx) return;
    if (playback.isPovActive) playback.unlockCamera();

    const target = ctx.controls.target.clone();
    const dist = Math.max(120, ctx.camera.position.distanceTo(target));

    if (preset === 'tilt') {
      ctx.camTween.goalTarget.copy(target);
      ctx.camTween.goalPos.set(target.x + dist * 0.22, target.y + dist * 0.46, target.z + dist * 0.86);
      ctx.camTween.active = true;
    } else if (preset === 'top') {
      ctx.camTween.goalTarget.copy(target);
      ctx.camTween.goalPos.set(target.x, target.y + dist * 0.98, target.z + dist * 0.08);
      ctx.camTween.active = true;
    } else {
      ctx.camTween.goalTarget.copy(target);
      ctx.camTween.goalPos.set(target.x, target.y + dist * 0.48, target.z + dist * 0.88);
      ctx.camTween.active = true;
    }
  };

  const povFrame = playback.isPovActive ? playback.playbackFrame : null;
  const povRun = playback.activeRunAtPlayback;
  const povSpeedColor = povFrame ? getWhistlerSpeedColor(povFrame.speedKmh) : '#38bdf8';

  return (
    <div className="map-stage">
      {webglError ? (
        <div className="webgl-fallback">
          <h3>3D Alpine Scene Unavailable</h3>
          <p>{webglError}</p>
          <button className="btn btn-primary-outline" onClick={() => onChangeMapViewMode('3d')}>
            Switch to 3D Satellite
          </button>
        </div>
      ) : (
        <div ref={containerRef} className="leaflet-map-container alpine-3d-canvas" />
      )}

      <MapOverlayControls
        mapViewMode={mapViewMode}
        onChangeMapViewMode={onChangeMapViewMode}
        colorMode={colorMode}
        onChangeColorMode={onChangeColorMode}
        mapLayer={mapLayer}
        onChangeMapLayer={onChangeMapLayer}
        showPisteOverlay={showPisteOverlay}
        onTogglePisteOverlay={onTogglePisteOverlay}
        hideChairlifts={hideChairlifts}
        onToggleChairlifts={onToggleChairlifts}
        units={units}
        isLoadingGeometry={isLoadingGeometry}
        terrainExaggeration={terrainExaggeration}
        onChangeTerrainExaggeration={setTerrainExaggeration}
        onSetCameraPreset={handleCameraPreset}
        cameraMode={playback.cameraMode}
        canStartPov={playback.canPlay}
        onStartPovReplay={() =>
          playback.isPovActive ? playback.exitPovReplay() : playback.startPovReplay('pov')
        }
        alpineLighting={lightingPreset}
        onChangeAlpineLighting={setLightingPreset}
        showFlurries={showFlurries}
        onToggleFlurries={() => setShowFlurries((v) => !v)}
      />

      {buildStatus && !webglError && (
        <div className="alpine-status-banner">{buildStatus}</div>
      )}

      {!webglError && povFrame && (
        <div className="pov-hud-overlay" role="region" aria-label="3D POV Telemetry HUD">
          <div className="pov-hud-telemetry">
            <div className="pov-hud-speed-block">
              <span className="pov-hud-speed-val" style={{ color: povSpeedColor }}>
                {formatSpeed(povFrame.speedKmh, units, 1).split(' ')[0]}
              </span>
              <span className="pov-hud-speed-unit">
                {units === 'imperial' ? 'MPH' : 'KM/H'}
              </span>
            </div>

            <div className="pov-hud-metrics">
              <div className="pov-hud-metric-row">
                <span className="pov-metric-chip">
                  <small>ALT</small>
                  <b>{formatAltitude(povFrame.eleM, units)}</b>
                </span>
                <span className="pov-metric-chip">
                  <small>SLOPE</small>
                  <b>
                    {povFrame.segType === 2
                      ? '▲ Lift'
                      : `${Math.round(Math.abs(povFrame.slopeDeg))}° (${Math.round(Math.abs(povFrame.gradePct))}%)`}
                  </b>
                </span>
                <span className="pov-metric-chip">
                  <small>HDG</small>
                  <b>
                    {bearingToCompass(povFrame.bearingDeg)} {Math.round(povFrame.bearingDeg)}°
                  </b>
                </span>
              </div>
              <div className="pov-hud-status-line">
                {povRun ? (
                  <>
                    <span className="pov-run-badge">RUN {povRun.runNumber}</span>
                    {povRun.trailNames && povRun.trailNames.length > 0 && (
                      <span className="pov-trail-label">{povRun.trailNames.join(' → ')}</span>
                    )}
                  </>
                ) : (
                  <span className="pov-status-text">
                    {povFrame.segType === 2 ? 'Chairlift / Ascent' : 'Mountain Transit'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="pov-hud-controls">
            <button
              className={`pov-hud-btn play ${playback.isPlaying ? 'playing' : ''}`}
              onClick={playback.togglePlay}
              title="Play / Pause (Space)"
            >
              {playback.isPlaying ? '⏸' : '▶'}
            </button>

            <div className="pov-cam-switcher">
              <button
                className={`pov-cam-btn ${playback.cameraMode === 'pov' ? 'active' : ''}`}
                onClick={() => playback.setCameraMode('pov')}
                title="First-Person Helmet Cam (C)"
              >
                POV
              </button>
              <button
                className={`pov-cam-btn ${playback.cameraMode === 'chase' ? 'active' : ''}`}
                onClick={() => playback.setCameraMode('chase')}
                title="3rd-Person Chase Cam (C)"
              >
                Chase
              </button>
            </div>

            {playback.cameraMode === 'chase' && (
              <div className="pov-cam-switcher" title="Toggle Snowboarder / Skier character">
                <button
                  className={`pov-cam-btn ${riderType === 'snowboarder' ? 'active' : ''}`}
                  onClick={() => setRiderType('snowboarder')}
                >
                  Board
                </button>
                <button
                  className={`pov-cam-btn ${riderType === 'skier' ? 'active' : ''}`}
                  onClick={() => setRiderType('skier')}
                >
                  Ski
                </button>
              </div>
            )}

            <div className="pov-speed-pills">
              {playback.availableSpeeds.map((spd) => (
                <button
                  key={spd}
                  className={`pov-speed-btn ${playback.playbackRate === spd ? 'active' : ''}`}
                  onClick={() => playback.setPlaybackRate(spd)}
                >
                  {spd}×
                </button>
              ))}
            </div>

            <button
              className="pov-hud-btn exit"
              onClick={playback.exitPovReplay}
              title="Exit 3D POV Replay (Esc)"
            >
              ✕ Exit
            </button>
          </div>
        </div>
      )}

      {!webglError && !povFrame && loadedWorld && (
        <div className="ml-controls-hint">
          {activeResort?.resortName}: {loadedWorld.forestData.totalTrees.toLocaleString()} 3D trees
          {loadedWorld.hasRealChm ? ' (1m CHM)' : ''} • Drag to orbit, right-drag to pan, scroll to zoom
        </div>
      )}
    </div>
  );
};
