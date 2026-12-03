import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ColorMode,
  CompactPoint,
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
  getPointColor
} from '../utils/resorts';
import { MapOverlayControls } from './MapOverlayControls';

interface MapCanvasProps {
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
  units: UnitSystem;
  isLoadingGeometry: boolean;
}

export const MapCanvas: React.FC<MapCanvasProps> = ({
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
  units,
  isLoadingGeometry
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const pisteLayerRef = useRef<L.TileLayer | null>(null);
  const pinsLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const tracksLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const hoverMarkerRef = useRef<L.CircleMarker | null>(null);
  const canvasRendererRef = useRef<L.Canvas | null>(null);

  const [currentZoom, setCurrentZoom] = useState<number>(4);

  const overviewSignature = useMemo(
    () => clusters.map((c) => c.resortId).join(','),
    [clusters]
  );

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const canvasRenderer = L.canvas({ padding: 0.5 });
    canvasRendererRef.current = canvasRenderer;

    const map = L.map(mapContainerRef.current, {
      center: [42.5, -98.5],
      zoom: 4,
      zoomControl: false,
      preferCanvas: true,
      renderer: canvasRenderer
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.control.scale({ position: 'bottomleft', imperial: true, metric: true }).addTo(map);

    baseLayerGroupRef.current = L.layerGroup().addTo(map);
    tracksLayerGroupRef.current = L.layerGroup().addTo(map);
    pinsLayerGroupRef.current = L.layerGroup().addTo(map);

    map.on('zoomend', () => {
      setCurrentZoom(map.getZoom());
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update Base Tile Layer
  useEffect(() => {
    const map = mapRef.current;
    const baseGroup = baseLayerGroupRef.current;
    if (!map || !baseGroup) return;

    baseGroup.clearLayers();

    if (mapLayer === 'satellite-hybrid') {
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          attribution: 'Tiles &copy; Esri, Maxar, Earthstar Geographics'
        }
      ).addTo(baseGroup);

      L.tileLayer(
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          opacity: 0.9
        }
      ).addTo(baseGroup);
    } else if (mapLayer === 'topo-terrain') {
      L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
        maxZoom: 17,
        attribution: 'Map data: &copy; OpenStreetMap contributors, SRTM | Map style: &copy; OpenTopoMap'
      }).addTo(baseGroup);
    } else if (mapLayer === 'light-piste') {
      L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
      }).addTo(baseGroup);
    } else {
      L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
      }).addTo(baseGroup);
    }
  }, [mapLayer]);

  // Update OpenSnowMap Ski Piste & Lift Overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (pisteLayerRef.current) {
      map.removeLayer(pisteLayerRef.current);
      pisteLayerRef.current = null;
    }

    if (showPisteOverlay) {
      pisteLayerRef.current = L.tileLayer('https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png', {
        maxZoom: 18,
        opacity: 0.85,
        attribution: 'Ski pistes &copy; OpenSnowMap.org'
      }).addTo(map);
    }
  }, [showPisteOverlay]);

  // Fly to bounds when selectedRun, selectedTrack, selectedResort, or overview filters change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (selectedRun) {
      const b = L.latLngBounds(selectedRun.bounds[0], selectedRun.bounds[1]);
      map.flyToBounds(b, { padding: [70, 70], maxZoom: 16, duration: 0.75 });
    } else if (selectedTrack) {
      const b = L.latLngBounds(selectedTrack.bounds[0], selectedTrack.bounds[1]);
      map.flyToBounds(b, { padding: [55, 55], maxZoom: 15, duration: 0.85 });
    } else if (selectedResort) {
      const b = L.latLngBounds(selectedResort.bounds[0], selectedResort.bounds[1]);
      map.flyToBounds(b, { padding: [55, 55], maxZoom: 14, duration: 0.85 });
    } else if (clusters.length > 0) {
      const allBounds = L.latLngBounds(clusters[0].bounds[0], clusters[0].bounds[1]);
      for (const c of clusters) {
        allBounds.extend(c.bounds[0]);
        allBounds.extend(c.bounds[1]);
      }
      map.flyToBounds(allBounds, { padding: [60, 60], maxZoom: 12, duration: 0.85 });
    }
  }, [selectedResort?.resortId, selectedTrack?.id, selectedRun?.runNumber, overviewSignature]);

  // Render GPS track polylines (skips rebuilds on zoom ticks)
  const shouldDrawTracks = Boolean(selectedTrack || selectedResort || currentZoom >= 10);

  useEffect(() => {
    const map = mapRef.current;
    const tracksGroup = tracksLayerGroupRef.current;
    const canvasRenderer = canvasRendererRef.current;
    if (!map || !tracksGroup || !canvasRenderer) return;

    tracksGroup.clearLayers();
    if (!shouldDrawTracks) return;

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

    const baseWeight = selectedTrack ? 3.5 : currentZoom >= 12 ? 2.8 : 2.2;

    tracksToDraw.forEach((trk, sessionIdx) => {
      const pts = trk.points;
      if (!pts || pts.length < 2) return;

      const trackLayer = L.featureGroup();
      const hasRunFocus = Boolean(selectedRun && selectedTrack?.id === trk.id);

      const isIndexInRun = (idx: number) =>
        hasRunFocus &&
        selectedRun !== null &&
        idx >= selectedRun.startIdx &&
        idx <= selectedRun.endIdx;

      let segCoords: [number, number][] = [[pts[0][0], pts[0][1]]];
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

      const flushSegment = (
        coords: [number, number][],
        color: string,
        segType: number,
        inRun: boolean
      ) => {
        if (coords.length < 2) return;
        if (hideChairlifts && segType === 2) return;

        const isLift = segType === 2 && colorMode === 'activity';
        const opacity = hasRunFocus
          ? inRun
            ? 1.0
            : 0.22
          : isLift
          ? 0.55
          : 0.92;
        const weight = hasRunFocus ? (inRun ? 4.5 : 2.0) : baseWeight;

        const line = L.polyline(coords, {
          renderer: canvasRenderer,
          color,
          weight,
          opacity,
          dashArray: isLift ? '5, 6' : undefined,
          smoothFactor: 1.0
        });
        (line as L.Polyline & { _baseRole?: string })._baseRole = hasRunFocus
          ? inRun
            ? 'run-focus'
            : 'dim'
          : 'normal';

        line.addTo(trackLayer);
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
          flushSegment(segCoords, currentColor, currentSegType, currentInRun);
          segCoords = [[pt[0], pt[1]]];
          currentColor = nextColor;
          currentSegType = nextSegType;
          currentInRun = nextInRun;
        } else if (
          nextColor !== currentColor ||
          nextInRun !== currentInRun ||
          (hideChairlifts && nextSegType !== currentSegType)
        ) {
          segCoords.push([pt[0], pt[1]]);
          flushSegment(segCoords, currentColor, currentSegType, currentInRun);
          segCoords = [[pt[0], pt[1]]];
          currentColor = nextColor;
          currentSegType = nextSegType;
          currentInRun = nextInRun;
        } else {
          segCoords.push([pt[0], pt[1]]);
        }
      }
      flushSegment(segCoords, currentColor, currentSegType, currentInRun);

      trackLayer.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectResort(trk.resortId);
        onSelectTrack(trk.id);
      });

      trackLayer.bindTooltip(
        `<div class="map-track-tooltip">
          <strong>${escapeHtml(trk.resortName)}</strong> — ${escapeHtml(trk.date)}<br/>
          <span>${escapeHtml(trk.name)}</span> • <b>${escapeHtml(formatSpeed(trk.topSpeedKmh, units, 1))}</b> max • <b>${escapeHtml(formatDistance(trk.totalDistanceKm, units, 1))}</b>
        </div>`,
        { sticky: true, direction: 'top', offset: [0, -8] }
      );

      trackLayer.addTo(tracksGroup);
    });
  }, [
    shouldDrawTracks,
    visibleTracks,
    selectedResort,
    selectedTrack,
    selectedRun,
    colorMode,
    hideChairlifts,
    units
  ]);

  // Adjust stroke weights cheaply on zoom without rebuilding polylines
  useEffect(() => {
    const tracksGroup = tracksLayerGroupRef.current;
    if (!tracksGroup) return;
    const baseWeight = selectedTrack ? 3.5 : currentZoom >= 12 ? 2.8 : 2.2;
    tracksGroup.eachLayer((fg) => {
      if (fg instanceof L.FeatureGroup) {
        fg.eachLayer((layer) => {
          if (layer instanceof L.Polyline) {
            const role = (layer as L.Polyline & { _baseRole?: string })._baseRole;
            if (role === 'normal') {
              layer.setStyle({ weight: baseWeight });
            }
          }
        });
      }
    });
  }, [currentZoom, selectedTrack?.id]);

  // Render Resort Location Pins & Top Speed Callout separately from polylines
  useEffect(() => {
    const map = mapRef.current;
    const pinsGroup = pinsLayerGroupRef.current;
    if (!map || !pinsGroup) return;

    pinsGroup.clearLayers();

    // Top Speed Callout Badge Marker (focused track, run, or zoomed-in resort)
    if (selectedRun || selectedTrack || (selectedResort && currentZoom >= 12)) {
      const bestTrack = selectedTrack
        ? selectedTrack
        : selectedResort!.tracks.reduce(
            (best, t) => (t.topSpeedKmh > best.topSpeedKmh ? t : best),
            selectedResort!.tracks[0]
          );

      const speedPt = selectedRun ? selectedRun.topSpeedPoint : bestTrack?.topSpeedPoint;
      const speedVal = selectedRun ? selectedRun.topSpeedKmh : bestTrack?.topSpeedKmh ?? 0;

      if (bestTrack && speedPt && speedPt[0] !== 0) {
        const [lat, lon, ele] = speedPt;
        const speedBadgeIcon = L.divIcon({
          className: 'custom-speed-pin-wrapper',
          html: `
            <div class="speed-callout-pin">
              <div class="speed-callout-tag">⚡ ${selectedRun ? `RUN ${selectedRun.runNumber} ` : ''}MAX ${escapeHtml(formatSpeed(speedVal, units, 1))}</div>
              <div class="speed-callout-dot"></div>
            </div>
          `,
          iconSize: [140, 36],
          iconAnchor: [70, 32]
        });

        L.marker([lat, lon], { icon: speedBadgeIcon, zIndexOffset: 900 })
          .bindTooltip(
            `<strong>${selectedRun ? `Run ${selectedRun.runNumber} Top Speed` : 'Session Top Speed'}</strong><br/>Speed: ${escapeHtml(formatSpeed(speedVal, units, 1))}<br/>Altitude: ${escapeHtml(formatAltitude(ele, units))}<br/>Session: ${escapeHtml(bestTrack.date)}`,
            { direction: 'top', offset: [0, -28] }
          )
          .addTo(pinsGroup);
      }
    }

    // Resort Location Pins
    clusters.forEach((cluster) => {
      const isSelected = selectedResort?.resortId === cluster.resortId;
      if (isSelected && currentZoom >= 13) return;

      const pinHtml = `
        <div class="resort-map-pin ${isSelected ? 'active' : ''}">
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
        </div>
      `;

      const icon = L.divIcon({
        className: 'resort-pin-container',
        html: pinHtml,
        iconSize: [160, 48],
        iconAnchor: [80, 48]
      });

      const marker = L.marker(cluster.center, {
        icon,
        zIndexOffset: isSelected ? 1000 : cluster.totalDays * 10
      });

      marker.on('click', () => {
        onSelectTrack(null);
        onSelectResort(cluster.resortId);
      });

      marker.bindTooltip(
        `<div class="resort-pin-tooltip">
          <div class="rpt-head"><strong>${escapeHtml(cluster.resortName)}</strong> ${cluster.resortState ? `(${escapeHtml(cluster.resortState)})` : ''}</div>
          <div class="rpt-row"><span>Ski Days:</span> <b>${cluster.totalDays} days (${cluster.totalSessions} sessions)</b></div>
          <div class="rpt-row"><span>Total Distance:</span> <b>${escapeHtml(formatDistance(cluster.totalDistanceKm, units, 1))}</b></div>
          <div class="rpt-row"><span>Top Speed:</span> <b>${escapeHtml(formatSpeed(cluster.topSpeedKmh, units, 1))}</b></div>
          <div class="rpt-row"><span>Peak Altitude:</span> <b>${escapeHtml(formatAltitude(cluster.maxAltitudeM, units))}</b></div>
          <div class="rpt-row"><span>Total Vertical:</span> <b>${escapeHtml(formatAltitude(cluster.totalVerticalDropM, units))}</b></div>
          <div class="rpt-cta">Click pin to zoom into GPS tracks →</div>
        </div>`,
        { direction: 'top', offset: [0, -46] }
      );

      marker.addTo(pinsGroup);
    });
  }, [clusters, selectedResort, selectedTrack, selectedRun, currentZoom, units]);

  // Synchronized Hover / Playback Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (hoverMarkerRef.current) {
      map.removeLayer(hoverMarkerRef.current);
      hoverMarkerRef.current = null;
    }

    if (hoveredPoint) {
      const [lat, lon, ele, speed, segType] = hoveredPoint;
      const marker = L.circleMarker([lat, lon], {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#f97316',
        fillOpacity: 1
      }).addTo(map);

      marker
        .bindTooltip(
          `<strong>${escapeHtml(formatSpeed(speed, units, 1))}</strong> • ${escapeHtml(formatAltitude(ele, units))}<br/><span>${
            segType === 2 ? 'Chairlift / Ascent' : 'Downhill Run'
          }</span>`,
          { permanent: true, direction: 'top', offset: [0, -10], className: 'ChartHoverTooltip' }
        )
        .openTooltip();

      hoverMarkerRef.current = marker;
    }
  }, [hoveredPoint, units]);

  return (
    <div className="map-stage">
      <div ref={mapContainerRef} className="leaflet-map-container" />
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
      />
    </div>
  );
};
