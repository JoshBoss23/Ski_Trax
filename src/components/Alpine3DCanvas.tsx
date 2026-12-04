import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ColorMode,
  CompactPoint,
  FogLevel,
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
import {
  PovCameraMode,
  bearingToCompass,
  interpolateTrackAtTime
} from '../utils/povReplay';
import { TrackPlaybackController } from '../hooks/useTrackPlayback';
import { MapOverlayControls } from './MapOverlayControls';
import {
  ALPINE_FOREST_DENSITY_PRESETS,
  AlpineForestDensity,
  CanopyHeightMap,
  ChunkedForestResult,
  DemGrid,
  buildResortMasks,
  createGeoOrigin,
  generateChunkedTreePlacements,
  getResortDeciduousMix,
  latLonToLocalXZ,
  loadResortCanopyMap,
  loadResortDemGrid,
  sampleElevation
} from '../utils/alpineTerrain';
import {
  ALPINE_LIGHTING_PRESETS,
  AlpineCallout,
  AlpineLightingPresetId,
  AlpineRibbonMode,
  AlpineRiderType,
  AlpineShadowSystem,
  AnimatedSnowboarder,
  ChunkedConiferForest,
  LiftCableSample,
  RiderLiftSync,
  buildAlpineCallouts,
  computeAlpineFogDensity,
  createAlpineShadowSystem,
  createBuildingsMesh,
  createCarvedTrailSystem,
  createChairliftSystem,
  createChaseSkierMesh,
  createChaseSnowboarderMesh,
  createChunkedConiferForest,
  createRiderChairMesh,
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
  fogLevel: FogLevel;
  onChangeFogLevel: (level: FogLevel) => void;
  units: UnitSystem;
  isLoadingGeometry: boolean;
}

interface LoadedAlpineWorld {
  resortId: string;
  grid: DemGrid;
  pistes: ResortPisteWay[];
  infra: ResortInfraData | null;
  canopyMap: CanopyHeightMap | null;
  splatData: Uint8Array;
  splatSize: number;
  forestData: ChunkedForestResult;
  forestDensity: AlpineForestDensity;
  forestBuildMs: number;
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
  fogLevel,
  onChangeFogLevel,
  units,
  isLoadingGeometry
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [buildStatus, setBuildStatus] = useState<string | null>(null);
  const [terrainExaggeration, setTerrainExaggeration] = useState<number>(1.35);
  const [lightingPreset, setLightingPreset] = useState<AlpineLightingPresetId>('tactical');
  const [riderType, setRiderType] = useState<AlpineRiderType>('snowboarder');
  const [povRibbonMode, setPovRibbonMode] = useState<AlpineRibbonMode>('fade');
  const [showFlurries, setShowFlurries] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [forestDensity, setForestDensity] = useState<AlpineForestDensity>('dense');
  const [loadedWorld, setLoadedWorld] = useState<LoadedAlpineWorld | null>(null);

  const cycleForestDensity = () => {
    setForestDensity((prev) =>
      prev === 'standard'
        ? 'dense'
        : prev === 'dense'
        ? 'ultra'
        : prev === 'ultra'
        ? 'extreme'
        : 'standard'
    );
  };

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

  const callouts = useMemo<AlpineCallout[]>(() => {
    if (!loadedWorld || !activeResort) return [];
    return buildAlpineCallouts({
      resortName: activeResort.resortName,
      grid: loadedWorld.grid,
      pistes: loadedWorld.pistes,
      infra: loadedWorld.infra,
      tracks: activeResort.tracks,
      units
    });
  }, [loadedWorld, activeResort?.resortName, activeResort?.tracks, units]);

  const calloutElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const calloutsRef = useRef<AlpineCallout[]>(callouts);
  calloutsRef.current = callouts;
  const perfPillRef = useRef<HTMLDivElement | null>(null);
  const perfStatsSpanRef = useRef<HTMLSpanElement | null>(null);

  // Refs synced for the 60 FPS WebGL animation loop
  const playbackRef = useRef(playback);
  playbackRef.current = playback;
  const hoveredRef = useRef(hoveredPoint);
  hoveredRef.current = hoveredPoint;
  const exagRef = useRef(terrainExaggeration);
  exagRef.current = terrainExaggeration;
  const flurriesFlagRef = useRef(showFlurries);
  flurriesFlagRef.current = showFlurries;
  const showLabelsRef = useRef(showLabels);
  showLabelsRef.current = showLabels;
  const forestDensityRef = useRef<AlpineForestDensity>(forestDensity);
  forestDensityRef.current = forestDensity;
  const riderTypeRef = useRef<AlpineRiderType>(riderType);
  riderTypeRef.current = riderType;
  const povRibbonModeRef = useRef<AlpineRibbonMode>(povRibbonMode);
  povRibbonModeRef.current = povRibbonMode;
  const lightingRef = useRef<AlpineLightingPresetId>(lightingPreset);
  lightingRef.current = lightingPreset;
  const fogLevelRef = useRef<FogLevel>(fogLevel);
  fogLevelRef.current = fogLevel;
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
    riderChairMesh: THREE.Group;
    snowboarder: AnimatedSnowboarder;
    skierMesh: THREE.Group;
    carvedTrail: ReturnType<typeof createCarvedTrailSystem>;
    beaconMesh: THREE.Mesh;
    updateChairlifts: (simTimeSec: number, riderSync?: RiderLiftSync) => void;
    sampleLiftCable: (
      x: number,
      z: number,
      dirX: number,
      dirZ: number,
      maxDistM?: number
    ) => LiftCableSample | null;
    setRibbonOpacity: (scale: number) => void;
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
    riderGroup.rotation.order = 'YXZ';
    const riderChairMesh = createRiderChairMesh();
    riderChairMesh.visible = false;
    const snowboarder = createChaseSnowboarderMesh();
    const skierMesh = createChaseSkierMesh();
    skierMesh.visible = false;
    riderGroup.add(riderChairMesh);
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

    const spray = createSprayParticlesSystem(150);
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
      riderChairMesh,
      snowboarder,
      skierMesh,
      carvedTrail,
      beaconMesh,
      updateChairlifts: () => {},
      sampleLiftCable: () => null,
      setRibbonOpacity: () => {},
      flurries,
      spray,
      camTween
    };

    // Smooth camera & rider state for POV / Chase & pre-allocated frustum helpers
    const smoothPos = new THREE.Vector3();
    const smoothTarget = new THREE.Vector3();
    const smoothRiderPos = new THREE.Vector3();
    const camFrustum = new THREE.Frustum();
    const shadowFrustum = new THREE.Frustum();
    const projScreenMat = new THREE.Matrix4();
    const projVec = new THREE.Vector3();
    const placedCalloutBoxes: Array<[number, number, number, number]> = [];
    let smoothInit = false;
    let prevCamMode: PovCameraMode = 'free';
    let smoothRiderYaw = 0;
    let smoothCamYaw = 0;
    let smoothSlopeRad = 0;
    let smoothBank = 0;
    let smoothLiftFactor = 0;
    let smoothLiftHeightAboveGround = 0;
    let smoothRibbonOpacity = 1.0;
    let liftSimTimeSec = 0;

    const lerpAngleRad = (cur: number, target: number, alpha: number): number => {
      let diff = target - cur;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      return cur + diff * Math.max(0, Math.min(1, alpha));
    };

    let rafId = 0;
    let lastMs = performance.now();
    let elapsedSec = 0;
    let fpsEma = 60;
    let lastPerfDomMs = 0;

    const animate = (nowMs: number) => {
      rafId = requestAnimationFrame(animate);
      const rawDtMs = Math.max(1, nowMs - lastMs);
      const dt = Math.min(0.05, Math.max(0.001, rawDtMs / 1000));
      lastMs = nowMs;
      elapsedSec += dt;

      const instFps = Math.min(240, 1000 / rawDtMs);
      fpsEma = fpsEma + (instFps - fpsEma) * 0.08;

      const ctx = threeRef.current;
      if (!ctx) return;

      if (ctx.forest) {
        ctx.forest.material.uniforms.uTime.value = elapsedSec;
      }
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
      let riderLiftSync: RiderLiftSync | undefined;

      if (world && frame && (camMode === 'pov' || camMode === 'chase')) {
        ctx.controls.enabled = false;
        ctx.camTween.active = false;

        // Sub-frame 60 FPS Centripetal Catmull-Rom evaluation between React ticks
        const sinceSyncSec = pb.isPlaying
          ? Math.min(0.05, Math.max(0, (nowMs - pb.liveSyncMsRef.current) / 1000))
          : 0;
        const liveTimeSec = pb.isPlaying
          ? Math.max(
              pb.playStartSec,
              Math.min(pb.playEndSec, pb.liveTimeRef.current + sinceSyncSec * pb.playbackRate)
            )
          : pb.playbackTimeSec;
        liftSimTimeSec = liveTimeSec;
        const liveFrame =
          pb.smoothedPoints.length >= 2
            ? interpolateTrackAtTime(
                pb.smoothedPoints,
                liveTimeSec,
                camMode === 'pov' ? 45 : 55
              ) ?? frame
            : frame;

        const [sx, sz] = latLonToLocalXZ(world.grid.origin, liveFrame.lat, liveFrame.lon);
        const rawGroundY = (sampleElevation(world.grid, sx, sz) - world.grid.minEleM) * exag;

        const tanRad = (liveFrame.tangentBearingDeg * Math.PI) / 180;
        const tanX = Math.sin(tanRad);
        const tanZ = -Math.cos(tanRad);

        const cableSample = liveFrame.isAerialLiftRide
          ? ctx.sampleLiftCable(sx, sz, tanX, tanZ, 44)
          : null;

        let effectiveLiftFactor = 0;
        let targetX = sx;
        let targetZ = sz;
        let snappedGroundY = rawGroundY;
        let targetLiftHeightAboveGround = 0;

        if (liveFrame.isAerialLiftRide && !cableSample?.isSurface) {
          if (cableSample) {
            const endDist = Math.min(cableSample.distFromStartM, cableSample.distFromEndM);
            const termU = Math.max(0, Math.min(1, endDist / 26));
            const termRamp = termU * termU * (3 - 2 * termU);
            effectiveLiftFactor = Math.min(liveFrame.liftClearanceFactor, termRamp);
            targetX = sx + (cableSample.cablePos.x - sx) * effectiveLiftFactor;
            targetZ = sz + (cableSample.cablePos.z - sz) * effectiveLiftFactor;
            snappedGroundY =
              (sampleElevation(world.grid, targetX, targetZ) - world.grid.minEleM) * exag;
            const hangerDrop = cableSample.isGondola ? 2.45 : 2.18;
            const aerialHeight = Math.max(0, cableSample.cablePos.y - hangerDrop - snappedGroundY);
            targetLiftHeightAboveGround = aerialHeight * effectiveLiftFactor;
            if (effectiveLiftFactor > 0.12) {
              riderLiftSync = {
                loopId: cableSample.loopId,
                distFromStartM: cableSample.distFromStartM,
                active: true
              };
            }
          } else {
            effectiveLiftFactor = liveFrame.liftClearanceFactor;
            targetLiftHeightAboveGround = 8.5 * effectiveLiftFactor;
          }
        }

        const jumpReset =
          !smoothInit ||
          prevCamMode !== camMode ||
          liveFrame.isGap ||
          Math.hypot(targetX - smoothRiderPos.x, targetZ - smoothRiderPos.z) > 28;

        if (jumpReset) {
          smoothRiderPos.set(targetX, snappedGroundY + targetLiftHeightAboveGround, targetZ);
          smoothLiftFactor = effectiveLiftFactor;
          smoothLiftHeightAboveGround = targetLiftHeightAboveGround;
        } else {
          const xzAlpha = 1 - Math.exp(-dt * 15);
          smoothRiderPos.x += (targetX - smoothRiderPos.x) * xzAlpha;
          smoothRiderPos.z += (targetZ - smoothRiderPos.z) * xzAlpha;
          smoothLiftFactor += (effectiveLiftFactor - smoothLiftFactor) * (1 - Math.exp(-dt * 5.0));
          smoothLiftHeightAboveGround +=
            (targetLiftHeightAboveGround - smoothLiftHeightAboveGround) *
            (1 - Math.exp(-dt * 6.0));
          const curGroundY =
            (sampleElevation(world.grid, smoothRiderPos.x, smoothRiderPos.z) - world.grid.minEleM) *
            exag;
          smoothRiderPos.y = curGroundY + smoothLiftHeightAboveGround;
        }

        const splineYaw = Math.atan2(-tanX, -tanZ);
        const targetRiderYaw =
          effectiveLiftFactor > 0.25 && cableSample
            ? lerpAngleRad(splineYaw, cableSample.cableYaw, Math.min(1, effectiveLiftFactor))
            : splineYaw;

        smoothRiderYaw = jumpReset
          ? targetRiderYaw
          : lerpAngleRad(smoothRiderYaw, targetRiderYaw, 1 - Math.exp(-dt * 10));

        const rDirX = -Math.sin(smoothRiderYaw);
        const rDirZ = -Math.cos(smoothRiderYaw);

        // Sample terrain slope across an 8 m ski base along travel direction
        const eleAhead = sampleElevation(
          world.grid,
          smoothRiderPos.x + rDirX * 4,
          smoothRiderPos.z + rDirZ * 4
        );
        const eleBehind = sampleElevation(
          world.grid,
          smoothRiderPos.x - rDirX * 4,
          smoothRiderPos.z - rDirZ * 4
        );
        const rawSlopeRad = Math.max(
          -0.46,
          Math.min(0.46, Math.atan2((eleAhead - eleBehind) * exag, 8))
        );
        smoothSlopeRad = jumpReset
          ? rawSlopeRad
          : smoothSlopeRad + (rawSlopeRad - smoothSlopeRad) * (1 - Math.exp(-dt * 7));

        // Frame-rate-independent carving lean driven by spline turn rate + speed
        const speedMps = liveFrame.speedKmh / 3.6;
        const speedScale = Math.min(1, speedMps / 10);
        const targetBank =
          liveFrame.segType === 2
            ? 0
            : Math.max(-0.34, Math.min(0.34, liveFrame.turnRateRadPerSec * 0.42 * speedScale));
        smoothBank = jumpReset
          ? targetBank
          : smoothBank + (targetBank - smoothBank) * (1 - Math.exp(-dt * 5.5));

        const camYawRate = camMode === 'chase' ? 3.8 : 5.2;
        smoothCamYaw = jumpReset
          ? smoothRiderYaw
          : lerpAngleRad(smoothCamYaw, smoothRiderYaw, 1 - Math.exp(-dt * camYawRate));
        const camDirX = -Math.sin(smoothCamYaw);
        const camDirZ = -Math.cos(smoothCamYaw);

        const desiredPos = new THREE.Vector3();
        const desiredTarget = new THREE.Vector3();

        if (camMode === 'pov') {
          if (Math.abs(ctx.camera.fov - 62) > 0.2) {
            ctx.camera.fov = 62;
            ctx.camera.updateProjectionMatrix();
          }
          ctx.riderGroup.visible = false;
          ctx.riderChairMesh.visible = false;
          ctx.carvedTrail.update(null, false, jumpReset);

          const eyeOffset = 1.95 - 0.53 * smoothLiftFactor;
          desiredPos.set(smoothRiderPos.x, smoothRiderPos.y + eyeOffset, smoothRiderPos.z);
          const lookDist = 42;
          const eleAhead42 =
            (sampleElevation(
              world.grid,
              smoothRiderPos.x + camDirX * lookDist,
              smoothRiderPos.z + camDirZ * lookDist
            ) -
              world.grid.minEleM) *
            exag;
          const slopeDrop = Math.tan(smoothSlopeRad) * lookDist;
          const lookY = Math.max(
            eleAhead42 + 1.1 + 1.2 * smoothLiftFactor,
            smoothRiderPos.y +
              eyeOffset +
              slopeDrop -
              (smoothLiftFactor > 0.2 ? 0.8 : 2.55)
          );
          desiredTarget.set(
            smoothRiderPos.x + camDirX * lookDist,
            lookY,
            smoothRiderPos.z + camDirZ * lookDist
          );
          ctx.camera.up.set(Math.sin(smoothBank * 0.3), Math.cos(smoothBank * 0.3), 0);
        } else {
          if (Math.abs(ctx.camera.fov - 52) > 0.2) {
            ctx.camera.fov = 52;
            ctx.camera.updateProjectionMatrix();
          }
          const isBoard = riderTypeRef.current === 'snowboarder';
          const onChair = smoothLiftFactor > 0.15;
          const isLiftNow = onChair || liveFrame.segType === 2;
          ctx.snowboarder.group.visible = isBoard;
          ctx.skierMesh.visible = !isBoard;
          ctx.skierMesh.position.y = onChair ? 0.12 : 0;
          ctx.riderChairMesh.visible = onChair;
          ctx.riderGroup.visible = true;
          ctx.riderGroup.position.copy(smoothRiderPos);
          ctx.riderGroup.rotation.set(
            isLiftNow ? 0 : smoothSlopeRad,
            smoothRiderYaw,
            -smoothBank * (isBoard ? 1.45 : 1.15)
          );
          if (isBoard) {
            ctx.snowboarder.updatePose(
              smoothBank * 1.45,
              speedMps,
              elapsedSec,
              isLiftNow,
              smoothSlopeRad
            );
          }
          ctx.carvedTrail.update(
            ctx.riderGroup.position,
            !isLiftNow,
            jumpReset
          );

          const backDist = 11.5 + 1.5 * smoothLiftFactor;
          const camX = smoothRiderPos.x - camDirX * backDist;
          const camZ = smoothRiderPos.z - camDirZ * backDist;
          const camGround =
            (sampleElevation(world.grid, camX, camZ) - world.grid.minEleM) * exag;
          const camHeightOffset = 4.4 - 1.1 * smoothLiftFactor;
          desiredPos.set(camX, Math.max(camGround + 2.2, smoothRiderPos.y + camHeightOffset), camZ);
          const liftLookUp = Math.max(0, Math.tan(smoothSlopeRad)) * 10 * smoothLiftFactor;
          desiredTarget.set(
            smoothRiderPos.x + camDirX * 14,
            smoothRiderPos.y + 1.3 + liftLookUp,
            smoothRiderPos.z + camDirZ * 14
          );
          ctx.camera.up.set(0, 1, 0);
        }

        shadowFocus.set(
          smoothRiderPos.x + camDirX * 32,
          smoothRiderPos.y,
          smoothRiderPos.z + camDirZ * 32
        );
        hasRiderFocus = true;

        if (jumpReset) {
          smoothPos.copy(desiredPos);
          smoothTarget.copy(desiredTarget);
          smoothInit = true;
        } else {
          const posAlpha = 1 - Math.exp(-dt * (camMode === 'pov' ? 14 : 7.5));
          const tgtAlpha = 1 - Math.exp(-dt * (camMode === 'pov' ? 6.5 : 7.0));
          smoothPos.lerp(desiredPos, posAlpha);
          smoothTarget.lerp(desiredTarget, tgtAlpha);
        }

        ctx.camera.position.copy(smoothPos);
        ctx.camera.lookAt(smoothTarget);
        prevCamMode = camMode;

        ctx.spray.update(
          ctx.riderGroup.position,
          new THREE.Vector2(rDirX, rDirZ),
          smoothBank,
          dt,
          camMode === 'chase' && pb.isPlaying && smoothLiftFactor <= 0.15 && liveFrame.segType !== 2,
          speedMps
        );
      } else {
        smoothInit = false;
        smoothLiftFactor = 0;
        smoothLiftHeightAboveGround = 0;
        prevCamMode = 'free';
        ctx.controls.enabled = true;
        ctx.riderGroup.visible = false;
        ctx.riderChairMesh.visible = false;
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

        if (pb.isPlaying) {
          const sinceSyncSec = Math.min(
            0.05,
            Math.max(0, (nowMs - pb.liveSyncMsRef.current) / 1000)
          );
          liftSimTimeSec = Math.max(
            pb.playStartSec,
            Math.min(pb.playEndSec, pb.liveTimeRef.current + sinceSyncSec * pb.playbackRate * 8)
          );
        } else {
          liftSimTimeSec += dt;
        }
      }

      ctx.updateChairlifts(liftSimTimeSec, riderLiftSync);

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

      // Smoothly fade GPS ribbon opacity in POV / Chase modes (Full / Fade / Off)
      const targetRibbonOpacity =
        camMode === 'free'
          ? 1.0
          : povRibbonModeRef.current === 'full'
          ? 1.0
          : povRibbonModeRef.current === 'fade'
          ? 0.22
          : 0.0;
      if (Math.abs(targetRibbonOpacity - smoothRibbonOpacity) < 0.003) {
        smoothRibbonOpacity = targetRibbonOpacity;
      } else {
        smoothRibbonOpacity +=
          (targetRibbonOpacity - smoothRibbonOpacity) * (1 - Math.exp(-dt * 9));
      }
      ctx.setRibbonOpacity(smoothRibbonOpacity);

      let frameCalls = 0;
      let frameTris = 0;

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
        frameCalls += ctx.renderer.info.render.calls;
        frameTris += ctx.renderer.info.render.triangles;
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
      frameCalls += ctx.renderer.info.render.calls;
      frameTris += ctx.renderer.info.render.triangles;

      if (nowMs - lastPerfDomMs >= 350) {
        lastPerfDomMs = nowMs;
        const roundedFps = Math.round(fpsEma);
        const triLabel =
          frameTris >= 1_000_000
            ? `${(frameTris / 1_000_000).toFixed(2)}M`
            : `${Math.round(frameTris / 1000)}k`;
        if (perfPillRef.current && world) {
          perfPillRef.current.dataset.fps = String(roundedFps);
          perfPillRef.current.dataset.tris = String(frameTris);
          perfPillRef.current.dataset.calls = String(frameCalls);
          perfPillRef.current.dataset.trees = String(world.forestData.totalTrees);
          perfPillRef.current.dataset.buildMs = String(world.forestBuildMs);
          perfPillRef.current.dataset.density = world.forestDensity;
        }
        if (perfStatsSpanRef.current) {
          perfStatsSpanRef.current.textContent = `${roundedFps} FPS · ${triLabel} tris · ${frameCalls} calls`;
        }
      }

      // Update projected screen-space Tactical 3D callout pins (zero React state churn)
      const list = calloutsRef.current;
      const els = calloutElsRef.current;
      const viewW = ctx.renderer.domElement.clientWidth;
      const viewH = ctx.renderer.domElement.clientHeight;
      if (!world || !showLabelsRef.current || viewW < 20 || viewH < 20) {
        for (let i = 0; i < list.length; i++) {
          const el = els.get(list[i].id);
          if (el) el.style.opacity = '0';
        }
      } else {
        placedCalloutBoxes.length = 0;
        const camPos = ctx.camera.position;
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          const el = els.get(c.id);
          if (!el) continue;

          const yOffset = c.kind === 'peak' ? 28 : c.kind === 'lift' ? 16 : 8;
          const wy = (c.eleM - world.grid.minEleM) * exag + yOffset;
          const d = Math.hypot(c.x - camPos.x, wy - camPos.y, c.z - camPos.z);
          const maxD = camMode === 'free' ? 4800 : c.kind === 'trail' ? 750 : 1200;

          if (d < 12 || d > maxD) {
            el.style.opacity = '0';
            continue;
          }

          projVec.set(c.x, wy, c.z).project(ctx.camera);
          if (projVec.z < -1 || projVec.z > 1) {
            el.style.opacity = '0';
            continue;
          }

          const sx = (projVec.x * 0.5 + 0.5) * viewW;
          const sy = (-projVec.y * 0.5 + 0.5) * viewH;
          if (sx < 58 || sx > viewW - 58 || sy < 56 || sy > viewH - 44) {
            el.style.opacity = '0';
            continue;
          }

          const x0 = sx - 58;
          const y0 = sy - 30;
          const x1 = sx + 58;
          const y1 = sy + 2;
          let overlapped = false;
          for (let j = 0; j < placedCalloutBoxes.length; j++) {
            const b = placedCalloutBoxes[j];
            if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) {
              overlapped = true;
              break;
            }
          }
          if (overlapped) {
            el.style.opacity = '0';
            continue;
          }

          placedCalloutBoxes.push([x0, y0, x1, y1]);
          const fadeStart = maxD * 0.72;
          const fade = d <= fadeStart ? 1 : Math.max(0, 1 - (d - fadeStart) / (maxD - fadeStart));
          el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
          el.style.opacity = ((c.kind === 'peak' ? 0.98 : 0.92) * fade).toFixed(3);
        }
      }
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

        const activeDensity = forestDensityRef.current;
        const tForest0 = performance.now();
        const forestData = generateChunkedTreePlacements({
          grid,
          splatData: masks.splatData,
          splatSize: masks.size,
          pistes,
          tracks: activeResort.tracks,
          resortId: activeResort.resortId,
          canopyMap,
          density: activeDensity
        });
        const forestBuildMs = Math.round(performance.now() - tForest0);
        if (cancelled) return;

        setLoadedWorld({
          resortId: activeResort.resortId,
          grid,
          pistes,
          infra,
          canopyMap,
          splatData: masks.splatData,
          splatSize: masks.size,
          forestData,
          forestDensity: activeDensity,
          forestBuildMs,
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

  // 2b. Regenerate forest chunks immediately on density preset changes without re-fetching DEM/CHM
  useEffect(() => {
    setLoadedWorld((prev) => {
      if (!prev || prev.forestDensity === forestDensity) return prev;
      const t0 = performance.now();
      const forestData = generateChunkedTreePlacements({
        grid: prev.grid,
        splatData: prev.splatData,
        splatSize: prev.splatSize,
        pistes: prev.pistes,
        tracks: activeResort?.tracks ?? [],
        resortId: prev.resortId,
        canopyMap: prev.canopyMap,
        density: forestDensity
      });
      const forestBuildMs = Math.round(performance.now() - t0);
      return {
        ...prev,
        forestData,
        forestDensity,
        forestBuildMs
      };
    });
  }, [forestDensity]);

  // 3a. Populate Three.js Terrain when LoadedWorld grid/splat changes
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx || !loadedWorld) return;

    if (ctx.terrain) {
      ctx.scene.remove(ctx.terrain.mesh);
      ctx.terrain.splatTexture.dispose();
      disposeObject3D(ctx.terrain.mesh);
      ctx.terrain = null;
    }

    const preset = ALPINE_LIGHTING_PRESETS[lightingPreset];
    const terrain = createTerrainMesh({
      grid: loadedWorld.grid,
      splatData: loadedWorld.splatData,
      splatSize: loadedWorld.splatSize,
      preset,
      exaggeration: exagRef.current,
      deciduousMix: getResortDeciduousMix(loadedWorld.resortId),
      shadowSystem: ctx.shadowSystem
    });
    terrain.material.uniforms.uFogDensity.value = computeAlpineFogDensity(
      preset.fogDensity,
      fogLevelRef.current
    );
    ctx.scene.add(terrain.mesh);
    ctx.terrain = terrain;
  }, [loadedWorld?.grid, loadedWorld?.splatData]);

  // 3b. Populate Three.js Forest Chunks when forestData updates (resort switch or density toggle)
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx || !loadedWorld) return;

    if (ctx.forest) {
      ctx.scene.remove(ctx.forest.group);
      ctx.forest.dispose();
      ctx.forest = null;
    }

    const preset = ALPINE_LIGHTING_PRESETS[lightingPreset];
    const forest = createChunkedConiferForest({
      chunks: loadedWorld.forestData.chunks,
      minEleM: loadedWorld.grid.minEleM,
      exaggeration: exagRef.current,
      preset
    });
    forest.material.uniforms.uFogDensity.value = computeAlpineFogDensity(
      preset.fogDensity,
      fogLevelRef.current
    );
    ctx.scene.add(forest.group);
    ctx.forest = forest;
  }, [loadedWorld?.forestData]);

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
    ctx.sampleLiftCable = lifts.sampleLiftCable;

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
  }, [loadedWorld?.grid, terrainExaggeration, activeResort?.tracks]);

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
    ctx.tracksGroup.add(ribbons.group);
    ctx.setRibbonOpacity = ribbons.setOpacityScale;
    const initOpacity =
      playbackRef.current.cameraMode === 'free'
        ? 1.0
        : povRibbonModeRef.current === 'full'
        ? 1.0
        : povRibbonModeRef.current === 'fade'
        ? 0.22
        : 0.0;
    ribbons.setOpacityScale(initOpacity);
  }, [loadedWorld?.grid, tracksInResort, selectedTrack, selectedRun, colorMode, hideChairlifts, terrainExaggeration]);

  // 5. Update Lighting Preset & Fog Level smoothly without rebuilding geometry
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx) return;
    const p = ALPINE_LIGHTING_PRESETS[lightingPreset];
    const effectiveFogDensity = computeAlpineFogDensity(p.fogDensity, fogLevel);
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
      u.uFogDensity.value = effectiveFogDensity;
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
      u.uFogDensity.value = effectiveFogDensity;
      u.uTreeDark.value.copy(p.treeDark);
      u.uTreeSnow.value.copy(p.treeSnow);
    }
  }, [lightingPreset, fogLevel]);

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
  }, [loadedWorld?.resortId, activeResort?.resortId, selectedTrack?.id, selectedRun?.runNumber, terrainExaggeration]);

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
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        setPovRibbonMode((m) => (m === 'fade' ? 'off' : m === 'off' ? 'full' : 'fade'));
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
        <>
          <div ref={containerRef} className="leaflet-map-container alpine-3d-canvas" />
          <div className="alpine-callouts-layer" aria-hidden="true">
            {callouts.map((c) => (
              <div
                key={c.id}
                ref={(el) => {
                  if (el) calloutElsRef.current.set(c.id, el);
                  else calloutElsRef.current.delete(c.id);
                }}
                className={`alpine-callout-pin kind-${c.kind}`}
                style={{ opacity: 0 }}
              >
                <div className="alpine-callout-pill">
                  {c.kind === 'peak' && <span className="callout-badge-icon">▲</span>}
                  {c.kind === 'lift' && <span className="callout-badge-icon">🚡</span>}
                  {c.kind === 'trail' && (
                    <span
                      className={`callout-diff-dot diff-${c.difficulty ?? 'blue'}`}
                    />
                  )}
                  <span className="callout-label">{c.label}</span>
                  {c.sublabel && <span className="callout-sublabel">{c.sublabel}</span>}
                </div>
                <span className="alpine-callout-stem" />
              </div>
            ))}
          </div>
        </>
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
        showLabels={showLabels}
        onToggleLabels={() => setShowLabels((v) => !v)}
        forestDensity={forestDensity}
        onCycleForestDensity={cycleForestDensity}
        fogLevel={fogLevel}
        onChangeFogLevel={onChangeFogLevel}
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

            <button
              className={`pov-hud-btn ribbon ${povRibbonMode !== 'full' ? 'active' : ''}`}
              onClick={() =>
                setPovRibbonMode((m) => (m === 'fade' ? 'off' : m === 'off' ? 'full' : 'fade'))
              }
              title="Cycle GPS ribbon in POV/Chase: Fade / Off / Full (R)"
            >
              {povRibbonMode === 'full'
                ? 'Ribbon: Full'
                : povRibbonMode === 'fade'
                ? 'Ribbon: Fade'
                : 'Ribbon: Off'}
            </button>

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

      {!webglError && loadedWorld && (
        <div
          ref={perfPillRef}
          className="ml-controls-hint"
          data-fps="60"
          data-tris="0"
          data-calls="0"
          data-trees={String(loadedWorld.forestData.totalTrees)}
          data-build-ms={String(loadedWorld.forestBuildMs)}
          data-density={loadedWorld.forestDensity}
        >
          {activeResort?.resortName}: {loadedWorld.forestData.totalTrees.toLocaleString()} 3D trees
          {loadedWorld.hasRealChm ? ' (1m CHM)' : ''} •{' '}
          <span ref={perfStatsSpanRef}>-- FPS</span>
          {!povFrame && ' • Drag to orbit, right-drag to pan, scroll to zoom'}
        </div>
      )}
    </div>
  );
};
