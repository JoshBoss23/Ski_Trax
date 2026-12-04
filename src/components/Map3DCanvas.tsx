import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import {
  ColorMode,
  CompactPoint,
  FogLevel,
  MapLayerId,
  MapViewMode,
  ResortCluster,
  SkiRunSegment,
  SkiTrackDataset,
  UnitSystem
} from '../types/gpx';
import {
  escapeHtml,
  formatAltitude,
  formatDistance,
  formatSpeed,
  getPointColor,
  getWhistlerSpeedColor
} from '../utils/resorts';
import {
  PovCameraSmoothState,
  bearingToCompass,
  computePovCameraPose,
  createInitialSmoothState
} from '../utils/povReplay';
import { TrackPlaybackController } from '../hooks/useTrackPlayback';
import { MapOverlayControls } from './MapOverlayControls';

interface Map3DCanvasProps {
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

const DEFAULT_FOV_DEG = 36.86989764584402;
const POV_FOV_DEG = 52;
const CHASE_FOV_DEG = 45;

const BASE_TILE_CONFIG: Record<
  MapLayerId,
  { tiles: string[]; maxzoom: number; attribution: string; labelsTiles?: string[] }
> = {
  'satellite-hybrid': {
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
    ],
    labelsTiles: [
      'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'
    ],
    maxzoom: 18,
    attribution: 'Tiles © Esri, Maxar, Earthstar Geographics'
  },
  'topo-terrain': {
    tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png'],
    maxzoom: 17,
    attribution: 'Map data © OpenStreetMap contributors | OpenTopoMap'
  },
  'light-piste': {
    tiles: ['https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png'],
    maxzoom: 19,
    attribution: '© OpenStreetMap contributors © CARTO'
  },
  'dark-alpine': {
    tiles: ['https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'],
    maxzoom: 19,
    attribution: '© OpenStreetMap contributors © CARTO'
  }
};

const MAPLIBRE_FOG_BLEND: Record<
  FogLevel,
  {
    dark: { horizon: number; ground: number };
    daylight: { horizon: number; ground: number };
  }
> = {
  off: { dark: { horizon: 0, ground: 0 }, daylight: { horizon: 0, ground: 0 } },
  light: { dark: { horizon: 0.25, ground: 0.14 }, daylight: { horizon: 0.30, ground: 0.18 } },
  medium: { dark: { horizon: 0.45, ground: 0.28 }, daylight: { horizon: 0.52, ground: 0.34 } },
  heavy: { dark: { horizon: 0.65, ground: 0.45 }, daylight: { horizon: 0.75, ground: 0.52 } }
};

function buildMapLibreSky(
  mapLayer: MapLayerId,
  fogLevel: FogLevel
): NonNullable<maplibregl.StyleSpecification['sky']> {
  const blends = MAPLIBRE_FOG_BLEND[fogLevel];
  if (mapLayer === 'dark-alpine') {
    return {
      'sky-color': '#0b1930',
      'sky-horizon-blend': 0.5,
      'horizon-color': '#1e3a5f',
      'horizon-fog-blend': blends.dark.horizon,
      'fog-color': '#13243d',
      'fog-ground-blend': blends.dark.ground
    };
  }
  return {
    'sky-color': '#4a86c8',
    'sky-horizon-blend': 0.55,
    'horizon-color': '#c9dff2',
    'horizon-fog-blend': blends.daylight.horizon,
    'fog-color': '#dce8f4',
    'fog-ground-blend': blends.daylight.ground
  };
}

function buildBaseStyle(
  mapLayer: MapLayerId,
  showPisteOverlay: boolean,
  terrainExaggeration: number,
  fogLevel: FogLevel
): maplibregl.StyleSpecification {
  const cfg = BASE_TILE_CONFIG[mapLayer];
  const sources: maplibregl.StyleSpecification['sources'] = {
    'base-raster': {
      type: 'raster',
      tiles: cfg.tiles,
      tileSize: 256,
      maxzoom: cfg.maxzoom,
      attribution: cfg.attribution
    },
    'terrain-dem': {
      type: 'raster-dem',
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      encoding: 'terrarium',
      tileSize: 256,
      maxzoom: 15
    },
    'tracks-source': {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] }
    }
  };

  const layers: maplibregl.LayerSpecification[] = [
    {
      id: 'base-raster-layer',
      type: 'raster',
      source: 'base-raster'
    }
  ];

  if (cfg.labelsTiles) {
    sources['labels-raster'] = {
      type: 'raster',
      tiles: cfg.labelsTiles,
      tileSize: 256,
      maxzoom: 18
    };
    layers.push({
      id: 'labels-raster-layer',
      type: 'raster',
      source: 'labels-raster',
      paint: { 'raster-opacity': 0.9 }
    });
  }

  layers.push({
    id: 'terrain-hillshade',
    type: 'hillshade',
    source: 'terrain-dem',
    paint: {
      'hillshade-exaggeration': 0.35,
      'hillshade-shadow-color': '#060b14'
    }
  });

  if (showPisteOverlay) {
    sources['opensnowmap-pistes'] = {
      type: 'raster',
      tiles: ['https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 18,
      attribution: 'Ski pistes © OpenSnowMap.org'
    };
    layers.push({
      id: 'pistes-overlay-layer',
      type: 'raster',
      source: 'opensnowmap-pistes',
      paint: { 'raster-opacity': 0.85 }
    });
  }

  layers.push(
    {
      id: 'tracks-lift-layer',
      type: 'line',
      source: 'tracks-source',
      filter: ['==', ['get', 'isLift'], true],
      layout: {
        'line-join': 'round',
        'line-cap': 'round'
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
        'line-dasharray': [2, 2]
      }
    },
    {
      id: 'tracks-solid-layer',
      type: 'line',
      source: 'tracks-source',
      filter: ['!=', ['get', 'isLift'], true],
      layout: {
        'line-join': 'round',
        'line-cap': 'round'
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity']
      }
    }
  );

  const sky = buildMapLibreSky(mapLayer, fogLevel);

  return {
    version: 8,
    sky,
    sources,
    layers,
    terrain: {
      source: 'terrain-dem',
      exaggeration: terrainExaggeration
    }
  };
}

export const Map3DCanvas: React.FC<Map3DCanvasProps> = ({
  clusters,
  visibleTracks,
  selectedResort,
  selectedTrack,
  selectedRun,
  onSelectResort,
  onSelectTrack,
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
  const mapRef = useRef<maplibregl.Map | null>(null);
  const pinsRef = useRef<maplibregl.Marker[]>([]);
  const speedPinRef = useRef<maplibregl.Marker | null>(null);
  const hoverMarkerRef = useRef<maplibregl.Marker | null>(null);
  const hoverPopupRef = useRef<maplibregl.Popup | null>(null);
  const trackTooltipRef = useRef<maplibregl.Popup | null>(null);
  const povSmoothRef = useRef<PovCameraSmoothState>(createInitialSmoothState());
  const lastCamUpdateRef = useRef<number>(0);
  const prevCameraModeRef = useRef(playback.cameraMode);
  const hadDemFallbackRef = useRef<boolean>(false);
  const [terrainSyncTick, setTerrainSyncTick] = useState<number>(0);
  const [mapReady, setMapReady] = useState<boolean>(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [terrainExaggeration, setTerrainExaggeration] = useState<number>(1.35);
  const [currentZoom, setCurrentZoom] = useState<number>(4);

  const callbacksRef = useRef({ onSelectResort, onSelectTrack });
  callbacksRef.current = { onSelectResort, onSelectTrack };

  const playbackRef = useRef(playback);
  playbackRef.current = playback;

  const overviewSignature = useMemo(
    () => clusters.map((c) => c.resortId).join(','),
    [clusters]
  );

  const isPovFirstPerson = playback.cameraMode === 'pov';

  // Build GeoJSON features for visible tracks
  const tracksGeoJson = useMemo(() => {
    const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
    const shouldDraw = Boolean(selectedTrack || selectedResort || currentZoom >= 9);
    if (!shouldDraw) {
      return { type: 'FeatureCollection' as const, features };
    }

    const tracksToDraw = selectedTrack
      ? [selectedTrack]
      : selectedResort
      ? selectedResort.tracks
      : visibleTracks;

    let globalMinEle = 99999;
    let globalMaxEle = 0;
    for (const t of tracksToDraw) {
      if (t.minAltitudeM > 0 && t.minAltitudeM < globalMinEle) globalMinEle = t.minAltitudeM;
      if (t.maxAltitudeM > globalMaxEle) globalMaxEle = t.maxAltitudeM;
    }
    if (globalMinEle > globalMaxEle) globalMinEle = 0;

    tracksToDraw.forEach((trk, sessionIdx) => {
      const pts = trk.points;
      if (!pts || pts.length < 2) return;

      const hasRunFocus = Boolean(selectedRun && selectedTrack?.id === trk.id);
      const isIndexInRun = (idx: number) =>
        hasRunFocus &&
        selectedRun !== null &&
        idx >= selectedRun.startIdx &&
        idx <= selectedRun.endIdx;

      let coords: [number, number][] = [[pts[0][1], pts[0][0]]];
      let currentColor = getPointColor(
        colorMode,
        pts[0][3],
        pts[0][2],
        pts[0][4],
        globalMinEle,
        globalMaxEle,
        sessionIdx
      );
      let currentSegType = pts[0][4];
      let currentInRun = isIndexInRun(0);

      const pushFeature = (
        segCoords: [number, number][],
        color: string,
        segType: number,
        inRun: boolean
      ) => {
        if (segCoords.length < 2) return;
        if (hideChairlifts && segType === 2) return;
        const isLift = segType === 2 && colorMode === 'activity';
        const opacity = isPovFirstPerson
          ? hasRunFocus
            ? inRun
              ? 0.72
              : 0.15
            : isLift
            ? 0.45
            : 0.72
          : hasRunFocus
          ? inRun
            ? 1.0
            : 0.22
          : isLift
          ? 0.65
          : 0.94;
        const width = isPovFirstPerson
          ? hasRunFocus
            ? inRun
              ? 3.2
              : 1.8
            : 3.2
          : hasRunFocus
          ? inRun
            ? 5.0
            : 2.2
          : selectedTrack
          ? 3.8
          : 3.0;

        features.push({
          type: 'Feature',
          properties: {
            trackId: trk.id,
            resortId: trk.resortId,
            resortName: trk.resortName,
            date: trk.date,
            name: trk.name,
            topSpeedKmh: trk.topSpeedKmh,
            totalDistanceKm: trk.totalDistanceKm,
            color,
            width,
            opacity,
            isLift
          },
          geometry: {
            type: 'LineString',
            coordinates: segCoords
          }
        });
      };

      for (let i = 1; i < pts.length; i++) {
        const pt = pts[i];
        const prev = pts[i - 1];
        const latDiff = Math.abs(pt[0] - prev[0]);
        const lonDiff = Math.abs(pt[1] - prev[1]);
        const isGap = pt[4] === -1 || latDiff > 0.0025 || lonDiff > 0.003;

        const nextColor = getPointColor(
          colorMode,
          pt[3],
          pt[2],
          pt[4],
          globalMinEle,
          globalMaxEle,
          sessionIdx
        );
        const nextSegType = pt[4];
        const nextInRun = isIndexInRun(i);

        if (isGap) {
          pushFeature(coords, currentColor, currentSegType, currentInRun);
          coords = [[pt[1], pt[0]]];
          currentColor = nextColor;
          currentSegType = nextSegType;
          currentInRun = nextInRun;
        } else if (
          nextColor !== currentColor ||
          nextInRun !== currentInRun ||
          (hideChairlifts && nextSegType !== currentSegType)
        ) {
          coords.push([pt[1], pt[0]]);
          pushFeature(coords, currentColor, currentSegType, currentInRun);
          coords = [[pt[1], pt[0]]];
          currentColor = nextColor;
          currentSegType = nextSegType;
          currentInRun = nextInRun;
        } else {
          coords.push([pt[1], pt[0]]);
        }
      }
      pushFeature(coords, currentColor, currentSegType, currentInRun);
    });

    return { type: 'FeatureCollection' as const, features };
  }, [
    visibleTracks,
    selectedResort,
    selectedTrack,
    selectedRun,
    colorMode,
    hideChairlifts,
    currentZoom,
    isPovFirstPerson
  ]);

  const tracksGeoJsonRef = useRef(tracksGeoJson);
  tracksGeoJsonRef.current = tracksGeoJson;

  // Initialize MapLibre 3D Map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    try {
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: buildBaseStyle(mapLayer, showPisteOverlay, terrainExaggeration, fogLevel),
        center: [-98.5, 42.5],
        zoom: 3.5,
        pitch: 0,
        bearing: 0,
        maxPitch: 85
      });

      map.addControl(
        new maplibregl.NavigationControl({ visualizePitch: true }),
        'bottom-right'
      );

      trackTooltipRef.current = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        className: 'ml-track-popup'
      });

      const attachTrackInteractions = () => {
        const src = map.getSource('tracks-source') as maplibregl.GeoJSONSource | undefined;
        if (src) {
          src.setData(tracksGeoJsonRef.current);
        }
      };

      map.on('load', () => {
        setMapReady(true);
        attachTrackInteractions();
      });

      map.on('style.load', () => {
        attachTrackInteractions();
      });

      map.on('zoomend', () => {
        if (!playbackRef.current.isPovActive) {
          setCurrentZoom(map.getZoom());
        }
      });

      const refreshMarkerElevation = (marker: maplibregl.Marker | null) => {
        const lngLat = marker?.getLngLat();
        if (marker && lngLat) {
          marker.setLngLat(lngLat);
        }
      };

      map.on('idle', () => {
        pinsRef.current.forEach(refreshMarkerElevation);
        refreshMarkerElevation(speedPinRef.current);
        refreshMarkerElevation(hoverMarkerRef.current);
        if (hadDemFallbackRef.current && playbackRef.current.isPovActive) {
          hadDemFallbackRef.current = false;
          setTerrainSyncTick((t) => t + 1);
        }
      });

      // Release POV camera lock if the user manually grabs/drags the 3D map
      map.on('dragstart', () => {
        if (playbackRef.current.isPovActive) {
          playbackRef.current.unlockCamera();
        }
      });

      const handleClick = (e: maplibregl.MapLayerMouseEvent) => {
        const feat = e.features?.[0];
        if (!feat?.properties) return;
        callbacksRef.current.onSelectResort(String(feat.properties.resortId));
        callbacksRef.current.onSelectTrack(String(feat.properties.trackId));
      };

      const handleMove = (e: maplibregl.MapLayerMouseEvent) => {
        const feat = e.features?.[0];
        if (!feat?.properties || !trackTooltipRef.current) return;
        map.getCanvas().style.cursor = 'pointer';
        const p = feat.properties;
        trackTooltipRef.current
          .setLngLat(e.lngLat)
          .setHTML(
            `<div class="map-track-tooltip">
              <strong>${escapeHtml(String(p.resortName))}</strong> — ${escapeHtml(String(p.date))}<br/>
              <span>${escapeHtml(String(p.name))}</span> • <b>${escapeHtml(formatSpeed(Number(p.topSpeedKmh), units, 1))}</b> max
            </div>`
          )
          .addTo(map);
      };

      const handleLeave = () => {
        map.getCanvas().style.cursor = '';
        trackTooltipRef.current?.remove();
      };

      map.on('click', 'tracks-solid-layer', handleClick);
      map.on('click', 'tracks-lift-layer', handleClick);
      map.on('mousemove', 'tracks-solid-layer', handleMove);
      map.on('mousemove', 'tracks-lift-layer', handleMove);
      map.on('mouseleave', 'tracks-solid-layer', handleLeave);
      map.on('mouseleave', 'tracks-lift-layer', handleLeave);

      map.on('error', (ev) => {
        if (ev.error && String(ev.error).toLowerCase().includes('webgl')) {
          setWebglError('WebGL 3D rendering is unavailable in this browser environment.');
        }
      });

      mapRef.current = map;

      return () => {
        hoverMarkerRef.current?.remove();
        hoverMarkerRef.current = null;
        hoverPopupRef.current?.remove();
        hoverPopupRef.current = null;
        trackTooltipRef.current?.remove();
        map.remove();
        mapRef.current = null;
        setMapReady(false);
      };
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'Unable to initialize 3D WebGL terrain.');
    }
  }, []);

  // Update style when base map or piste overlay changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setStyle(buildBaseStyle(mapLayer, showPisteOverlay, terrainExaggeration, fogLevel));
  }, [mapLayer, showPisteOverlay]);

  // Update sky/fog smoothly without reloading tiles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setSky(buildMapLibreSky(mapLayer, fogLevel));
  }, [mapLayer, fogLevel, mapReady]);

  // Update terrain exaggeration smoothly
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getSource('terrain-dem')) {
      map.setTerrain({ source: 'terrain-dem', exaggeration: terrainExaggeration });
    }
  }, [terrainExaggeration, mapReady]);

  // Update GeoJSON tracks source whenever features change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('tracks-source') as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData(tracksGeoJson);
    }
  }, [tracksGeoJson, mapReady]);

  // Fly/Fit bounds with 3D pitch on selection change (skip if POV replay is actively driving camera)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (playbackRef.current.cameraMode !== 'free') return;

    if (selectedRun) {
      const [[minLat, minLon], [maxLat, maxLon]] = selectedRun.bounds;
      map.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat]
        ],
        { padding: 90, maxZoom: 15.5, pitch: 60, bearing: -15, duration: 900 }
      );
    } else if (selectedTrack) {
      const [[minLat, minLon], [maxLat, maxLon]] = selectedTrack.bounds;
      map.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat]
        ],
        { padding: 80, maxZoom: 14.8, pitch: 58, bearing: -18, duration: 950 }
      );
    } else if (selectedResort) {
      const [[minLat, minLon], [maxLat, maxLon]] = selectedResort.bounds;
      map.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat]
        ],
        { padding: 80, maxZoom: 14.0, pitch: 56, bearing: -18, duration: 950 }
      );
    } else if (clusters.length > 0) {
      let minLat = 90;
      let maxLat = -90;
      let minLon = 180;
      let maxLon = -180;
      for (const c of clusters) {
        if (c.bounds[0][0] < minLat) minLat = c.bounds[0][0];
        if (c.bounds[0][1] < minLon) minLon = c.bounds[0][1];
        if (c.bounds[1][0] > maxLat) maxLat = c.bounds[1][0];
        if (c.bounds[1][1] > maxLon) maxLon = c.bounds[1][1];
      }
      map.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat]
        ],
        { padding: 70, maxZoom: 11.5, pitch: 0, bearing: 0, duration: 900 }
      );
    }
  }, [selectedResort?.resortId, selectedTrack?.id, selectedRun?.runNumber, overviewSignature, mapReady]);

  // Sync zoom state when exiting 3D POV Replay so marker thresholds stay accurate
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || playback.isPovActive) return;
    setCurrentZoom(map.getZoom());
  }, [playback.isPovActive, mapReady]);

  // Manage Resort HTML Markers & Top Speed Callout Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const clearMarkers = () => {
      pinsRef.current.forEach((m) => m.remove());
      pinsRef.current = [];
      if (speedPinRef.current) {
        speedPinRef.current.remove();
        speedPinRef.current = null;
      }
    };

    clearMarkers();

    // Top Speed Callout Pin (hidden in first-person POV so rider's view stays clear)
    if (
      playback.cameraMode !== 'pov' &&
      (selectedRun || selectedTrack || (selectedResort && currentZoom >= 11))
    ) {
      const bestTrack = selectedTrack
        ? selectedTrack
        : selectedResort!.tracks.reduce(
            (best, t) => (t.topSpeedKmh > best.topSpeedKmh ? t : best),
            selectedResort!.tracks[0]
          );

      const speedPt = selectedRun ? selectedRun.topSpeedPoint : bestTrack?.topSpeedPoint;
      const speedVal = selectedRun ? selectedRun.topSpeedKmh : bestTrack?.topSpeedKmh ?? 0;

      if (bestTrack && speedPt && speedPt[0] !== 0) {
        const host = document.createElement('div');
        host.className = 'ml-marker-host ml-speed-marker';

        const el = document.createElement('div');
        el.className = 'speed-callout-pin';
        el.innerHTML = `
          <div class="speed-callout-tag">⚡ ${selectedRun ? `RUN ${selectedRun.runNumber} ` : ''}MAX ${escapeHtml(formatSpeed(speedVal, units, 1))}</div>
          <div class="speed-callout-dot"></div>
        `;
        host.appendChild(el);

        speedPinRef.current = new maplibregl.Marker({
          element: host,
          anchor: 'bottom',
          offset: [0, 4]
        })
          .setLngLat([speedPt[1], speedPt[0]])
          .addTo(map);
      }
    }

    // Resort Pins (hidden during active 3D POV / Chase camera replay to keep view unobstructed)
    if (!playback.isPovActive) {
      clusters.forEach((cluster) => {
        const isSelected = selectedResort?.resortId === cluster.resortId;
        if (isSelected && currentZoom >= 12.5) return;

        const host = document.createElement('div');
        host.className = `ml-marker-host ml-resort-marker ${isSelected ? 'active' : ''}`;

        const el = document.createElement('div');
        el.className = `resort-map-pin ml-resort-pin ${isSelected ? 'active' : ''}`;
        el.innerHTML = `
          <div class="pin-badge-days">${cluster.totalDays}d</div>
          <div class="pin-body">
            <div class="pin-title">${escapeHtml(cluster.resortName)}</div>
            <div class="pin-metrics">
              <span>${escapeHtml(formatSpeed(cluster.topSpeedKmh, units, 0))}</span>
              <span>•</span>
              <span>${escapeHtml(formatDistance(cluster.totalDistanceKm, units, 0))}</span>
            </div>
          </div>
          <div class="pin-arrow"></div>
        `;
        host.appendChild(el);

        let downX = 0;
        let downY = 0;
        let hasPointerDown = false;
        host.addEventListener('pointerdown', (e) => {
          downX = e.clientX;
          downY = e.clientY;
          hasPointerDown = true;
        });
        host.addEventListener('click', (e) => {
          e.stopPropagation();
          if (hasPointerDown && Math.hypot(e.clientX - downX, e.clientY - downY) > 5) {
            hasPointerDown = false;
            return;
          }
          hasPointerDown = false;
          callbacksRef.current.onSelectTrack(null);
          callbacksRef.current.onSelectResort(cluster.resortId);
        });

        const marker = new maplibregl.Marker({ element: host, anchor: 'bottom' })
          .setLngLat([cluster.center[1], cluster.center[0]])
          .addTo(map);
        pinsRef.current.push(marker);
      });
    }

    return clearMarkers;
  }, [
    clusters,
    selectedResort,
    selectedTrack,
    selectedRun,
    currentZoom,
    playback.isPovActive,
    playback.cameraMode,
    units,
    mapReady
  ]);

  // 3D POV / Chase Camera Driver
  useEffect(() => {
    const map = mapRef.current;
    const frame = playback.playbackFrame;
    const mode = playback.cameraMode;
    const prevMode = prevCameraModeRef.current;
    prevCameraModeRef.current = mode;

    if (!map || !mapReady) return;

    if (mode === 'free' || !frame) {
      povSmoothRef.current = createInitialSmoothState();
      lastCamUpdateRef.current = 0;
      hadDemFallbackRef.current = false;
      let fovRestored = false;
      if (Math.abs(map.transform.fov - DEFAULT_FOV_DEG) > 0.05) {
        map.transform.fov = DEFAULT_FOV_DEG;
        fovRestored = true;
      }
      if (prevMode !== 'free' && mode === 'free' && !map.isMoving() && map.getPitch() > 60) {
        map.easeTo({ pitch: 58, duration: 400 });
      } else if (fovRestored) {
        map.triggerRepaint();
      }
      return;
    }

    const targetFov = mode === 'pov' ? POV_FOV_DEG : CHASE_FOV_DEG;
    if (Math.abs(map.transform.fov - targetFov) > 0.05) {
      map.transform.fov = targetFov;
    }

    const now = performance.now();
    const dtSec = lastCamUpdateRef.current > 0 ? (now - lastCamUpdateRef.current) / 1000 : 1 / 60;
    lastCamUpdateRef.current = now;

    hadDemFallbackRef.current = false;
    const queryGroundElevation = (lngLat: [number, number], fallbackEleM: number): number => {
      try {
        const terrain = map.terrain;
        if (terrain) {
          const demEle = terrain.getElevationForLngLatZoom(
            new maplibregl.LngLat(lngLat[0], lngLat[1]),
            map.transform.tileZoom
          );
          if (Number.isFinite(demEle) && (demEle !== 0 || Math.abs(fallbackEleM) <= 10)) {
            return demEle;
          }
        }
      } catch {
        // Fallback when DEM tile is not yet decoded
      }
      hadDemFallbackRef.current = true;
      return fallbackEleM * terrainExaggeration;
    };

    const pose = computePovCameraPose(
      frame,
      mode,
      queryGroundElevation,
      povSmoothRef.current,
      dtSec,
      terrainExaggeration
    );
    povSmoothRef.current = pose.smoothState;

    try {
      if (map.terrain && Number.isFinite(pose.toAltM)) {
        map.transform.elevation = pose.toAltM;
      }

      const camOpts = map.calculateCameraOptionsFromTo(
        new maplibregl.LngLat(pose.fromLngLat[0], pose.fromLngLat[1]),
        pose.fromAltM,
        new maplibregl.LngLat(pose.toLngLat[0], pose.toLngLat[1]),
        pose.toAltM
      );

      const safePitch = Math.max(
        pose.minPitch,
        Math.min(pose.maxPitch, camOpts.pitch ?? (mode === 'pov' ? 74 : 68))
      );
      const safeZoom = Math.max(
        13.5,
        Math.min(18.2, camOpts.zoom ?? (mode === 'pov' ? 16.5 : 15.6))
      );

      map.jumpTo({
        center: camOpts.center,
        zoom: safeZoom,
        pitch: safePitch,
        bearing: camOpts.bearing
      });
    } catch {
      // Guard against degenerate camera vectors
    }
  }, [playback.playbackFrame, playback.cameraMode, terrainExaggeration, terrainSyncTick, mapReady]);

  // Keyboard shortcuts during active 3D POV replay (Space = Play/Pause, C = POV/Chase, Esc = Exit)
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

  // Synchronized Hover / Smooth Interpolated Playback Beacon Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const activePt = playback.playbackFrame?.compactPoint ?? hoveredPoint;
    const hideBeacon = playback.cameraMode === 'pov';
    const hidePopup = playback.cameraMode !== 'free';

    if (!activePt || hideBeacon) {
      if (hoverMarkerRef.current) {
        hoverMarkerRef.current.remove();
        hoverMarkerRef.current = null;
      }
      if (hoverPopupRef.current) {
        hoverPopupRef.current.remove();
        hoverPopupRef.current = null;
      }
      return;
    }

    const [lat, lon, ele, speed, segType] = activePt;

    if (!hoverMarkerRef.current) {
      const host = document.createElement('div');
      host.className = 'ml-marker-host ml-hover-marker';

      const el = document.createElement('div');
      el.className = 'ml-hover-beacon';
      host.appendChild(el);

      hoverMarkerRef.current = new maplibregl.Marker({ element: host, anchor: 'center' })
        .setLngLat([lon, lat])
        .addTo(map);
    } else {
      hoverMarkerRef.current.setLngLat([lon, lat]);
    }

    if (hidePopup) {
      if (hoverPopupRef.current) {
        hoverPopupRef.current.remove();
        hoverPopupRef.current = null;
      }
      return;
    }

    const html = `<strong>${escapeHtml(formatSpeed(speed, units, 1))}</strong> • ${escapeHtml(
      formatAltitude(ele, units)
    )}<br/><span>${segType === 2 ? 'Chairlift / Ascent' : 'Downhill Run'}</span>`;

    if (!hoverPopupRef.current) {
      hoverPopupRef.current = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 14,
        className: 'ChartHoverTooltip'
      })
        .setLngLat([lon, lat])
        .setHTML(html)
        .addTo(map);
    } else {
      hoverPopupRef.current.setLngLat([lon, lat]).setHTML(html);
    }
  }, [hoveredPoint, playback.playbackFrame, playback.cameraMode, units, mapReady]);

  const handleCameraPreset = (preset: 'tilt' | 'top' | 'north') => {
    const map = mapRef.current;
    if (!map) return;
    if (playback.isPovActive) playback.unlockCamera();
    if (preset === 'tilt') map.easeTo({ pitch: 60, duration: 500 });
    else if (preset === 'top') map.easeTo({ pitch: 0, duration: 500 });
    else map.easeTo({ bearing: 0, duration: 500 });
  };

  const povFrame = playback.isPovActive ? playback.playbackFrame : null;
  const povRun = playback.activeRunAtPlayback;
  const povSpeedColor = povFrame ? getWhistlerSpeedColor(povFrame.speedKmh) : '#38bdf8';

  return (
    <div className="map-stage">
      {webglError ? (
        <div className="webgl-fallback">
          <h3>3D Terrain Unavailable</h3>
          <p>{webglError}</p>
          <button className="btn btn-primary-outline" onClick={() => onChangeMapViewMode('2d')}>
            Switch to 2D Map
          </button>
        </div>
      ) : (
        <div ref={containerRef} className="leaflet-map-container" />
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
        fogLevel={fogLevel}
        onChangeFogLevel={onChangeFogLevel}
      />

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

      {!webglError && !povFrame && (
        <div className="ml-controls-hint">
          Right-click drag or Ctrl+drag to orbit & tilt 3D mountain terrain
        </div>
      )}
    </div>
  );
};
