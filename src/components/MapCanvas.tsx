import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ColorMode,
  CompactPoint,
  MapLayerId,
  ResortCluster,
  SkiTrackDataset,
  UnitSystem
} from '../types/gpx';
import {
  formatAltitude,
  formatDistance,
  formatSpeed,
  getPointColor,
  SESSION_PALETTE
} from '../utils/resorts';

interface MapCanvasProps {
  clusters: ResortCluster[];
  visibleTracks: SkiTrackDataset[];
  selectedResort: ResortCluster | null;
  selectedTrack: SkiTrackDataset | null;
  onSelectResort: (resortId: string | null) => void;
  onSelectTrack: (trackId: string | null) => void;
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
}

export const MapCanvas: React.FC<MapCanvasProps> = ({
  clusters,
  visibleTracks,
  selectedResort,
  selectedTrack,
  onSelectResort,
  onSelectTrack,
  colorMode,
  onChangeColorMode,
  mapLayer,
  onChangeMapLayer,
  showPisteOverlay,
  onTogglePisteOverlay,
  hideChairlifts,
  onToggleChairlifts,
  hoveredPoint,
  units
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
      // High-res Esri World Imagery + Hybrid Reference Labels (matches Whistler & Park City reference images)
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
      // OpenTopoMap with contour lines and ski lifts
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
      // Dark Alpine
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

  // Fly to bounds when selectedTrack or selectedResort changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (selectedTrack) {
      const b = L.latLngBounds(selectedTrack.bounds[0], selectedTrack.bounds[1]);
      map.flyToBounds(b, { padding: [55, 55], maxZoom: 15, duration: 0.9 });
    } else if (selectedResort) {
      const b = L.latLngBounds(selectedResort.bounds[0], selectedResort.bounds[1]);
      map.flyToBounds(b, { padding: [55, 55], maxZoom: 14, duration: 0.9 });
    } else if (clusters.length > 0) {
      const allBounds = L.latLngBounds(clusters[0].bounds[0], clusters[0].bounds[1]);
      for (const c of clusters) {
        allBounds.extend(c.bounds[0]);
        allBounds.extend(c.bounds[1]);
      }
      map.flyToBounds(allBounds, { padding: [60, 60], maxZoom: 12, duration: 0.9 });
    }
  }, [selectedResort?.resortId, selectedTrack?.id]);

  // Render Resort Pins & Detailed GPS Paths
  useEffect(() => {
    const map = mapRef.current;
    const pinsGroup = pinsLayerGroupRef.current;
    const tracksGroup = tracksLayerGroupRef.current;
    const canvasRenderer = canvasRendererRef.current;
    if (!map || !pinsGroup || !tracksGroup || !canvasRenderer) return;

    pinsGroup.clearLayers();
    tracksGroup.clearLayers();

    // Determine which tracks should have their detailed GPS paths drawn:
    // - If a specific track is selected: draw that track in full detail (and optionally dim sibling tracks at that resort)
    // - If a resort is selected: draw all tracks at that resort
    // - If zoomed in (zoom >= 10) or fewer than 18 tracks filtered: draw all visibleTracks!
    // - Even in continental overview, draw all tracks so zoomed-in areas immediately show tracks, plus resort pins on top!
    const tracksToDraw = selectedTrack
      ? [selectedTrack]
      : selectedResort
      ? selectedResort.tracks
      : visibleTracks;

    // Compute elevation range for elevation color mode
    let globalMinEle = 99999;
    let globalMaxEle = 0;
    for (const t of tracksToDraw) {
      if (t.minAltitudeM > 0 && t.minAltitudeM < globalMinEle) globalMinEle = t.minAltitudeM;
      if (t.maxAltitudeM > globalMaxEle) globalMaxEle = t.maxAltitudeM;
    }
    if (globalMinEle > globalMaxEle) globalMinEle = 0;

    // Draw GPS paths
    tracksToDraw.forEach((trk, sessionIdx) => {
      const pts = trk.points;
      if (pts.length < 2) return;

      // Group consecutive segments of the same color to minimize Leaflet polyline objects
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

      const flushSegment = (coords: [number, number][], color: string, segType: number) => {
        if (coords.length < 2) return;
        if (hideChairlifts && segType === 2) return;

        const isLift = segType === 2 && colorMode === 'activity';
        const line = L.polyline(coords, {
          renderer: canvasRenderer,
          color,
          weight: selectedTrack ? 3.5 : currentZoom >= 12 ? 2.8 : 2.2,
          opacity: isLift ? 0.55 : 0.92,
          dashArray: isLift ? '5, 6' : undefined,
          smoothFactor: 1.0
        });

        line.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          onSelectResort(trk.resortId);
          onSelectTrack(trk.id);
        });

        line.bindTooltip(
          `<div class="map-track-tooltip">
            <strong>${trk.resortName}</strong> — ${trk.date}<br/>
            <span>${trk.name}</span> • <b>${formatSpeed(trk.topSpeedKmh, units, 1)}</b> max • <b>${formatDistance(trk.totalDistanceKm, units, 1)}</b>
          </div>`,
          { sticky: true, direction: 'top', offset: [0, -8] }
        );

        line.addTo(tracksGroup);
      };

      for (let i = 1; i < pts.length; i++) {
        const pt = pts[i];
        const prev = pts[i - 1];
        // Avoid drawing straight lines across large time/distance gaps (e.g., paused session)
        const latDiff = Math.abs(pt[0] - prev[0]);
        const lonDiff = Math.abs(pt[1] - prev[1]);
        const isGap = latDiff > 0.015 || lonDiff > 0.015;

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

        if (isGap) {
          flushSegment(segCoords, currentColor, currentSegType);
          segCoords = [[pt[0], pt[1]]];
          currentColor = nextColor;
          currentSegType = nextSegType;
        } else if (nextColor !== currentColor || (hideChairlifts && nextSegType !== currentSegType)) {
          segCoords.push([pt[0], pt[1]]);
          flushSegment(segCoords, currentColor, currentSegType);
          segCoords = [[pt[0], pt[1]]];
          currentColor = nextColor;
          currentSegType = nextSegType;
        } else {
          segCoords.push([pt[0], pt[1]]);
        }
      }
      flushSegment(segCoords, currentColor, currentSegType);
    });

    // If a track or single resort is focused, add a Top Speed Callout Badge Marker on the map!
    if (selectedTrack || (selectedResort && currentZoom >= 12)) {
      const bestTrack = selectedTrack
        ? selectedTrack
        : selectedResort!.tracks.reduce((best, t) => (t.topSpeedKmh > best.topSpeedKmh ? t : best), selectedResort!.tracks[0]);

      if (bestTrack && bestTrack.topSpeedPoint && bestTrack.topSpeedPoint[0] !== 0) {
        const [lat, lon, ele] = bestTrack.topSpeedPoint;
        const speedBadgeIcon = L.divIcon({
          className: 'custom-speed-pin-wrapper',
          html: `
            <div class="speed-callout-pin">
              <div class="speed-callout-tag">⚡ MAX ${formatSpeed(bestTrack.topSpeedKmh, units, 1)}</div>
              <div class="speed-callout-dot"></div>
            </div>
          `,
          iconSize: [120, 36],
          iconAnchor: [60, 32]
        });

        L.marker([lat, lon], { icon: speedBadgeIcon, zIndexOffset: 900 })
          .bindTooltip(
            `<strong>Top Speed Point</strong><br/>Speed: ${formatSpeed(bestTrack.topSpeedKmh, units, 1)}<br/>Altitude: ${formatAltitude(ele, units)}<br/>Session: ${bestTrack.date}`,
            { direction: 'top', offset: [0, -28] }
          )
          .addTo(pinsGroup);
      }
    }

    // Render Resort Location Pins
    // Show resort pins when in overview mode or zoomed out, or subtly when zoomed in
    clusters.forEach((cluster) => {
      const isSelected = selectedResort?.resortId === cluster.resortId;
      // When zoomed deeply into a resort (>= 13), hide the giant resort pin so it doesn't cover the ski trails
      if (isSelected && currentZoom >= 13) return;

      const pinHtml = `
        <div class="resort-map-pin ${isSelected ? 'active' : ''}">
          <div class="pin-badge-days">${cluster.totalDays}d</div>
          <div class="pin-body">
            <div class="pin-title">${cluster.resortName}</div>
            <div class="pin-metrics">
              <span>${formatSpeed(cluster.topSpeedKmh, units, 0)}</span>
              <span>•</span>
              <span>${formatDistance(cluster.totalDistanceKm, units, 0)}</span>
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
          <div class="rpt-head"><strong>${cluster.resortName}</strong> (${cluster.resortState})</div>
          <div class="rpt-row"><span>Ski Days:</span> <b>${cluster.totalDays} sessions</b></div>
          <div class="rpt-row"><span>Total Distance:</span> <b>${formatDistance(cluster.totalDistanceKm, units, 1)}</b></div>
          <div class="rpt-row"><span>Top Speed:</span> <b>${formatSpeed(cluster.topSpeedKmh, units, 1)}</b></div>
          <div class="rpt-row"><span>Peak Altitude:</span> <b>${formatAltitude(cluster.maxAltitudeM, units)}</b></div>
          <div class="rpt-row"><span>Total Vertical:</span> <b>${formatAltitude(cluster.totalVerticalDropM, units)}</b></div>
          <div class="rpt-cta">Click pin to zoom into GPS tracks →</div>
        </div>`,
        { direction: 'top', offset: [0, -46] }
      );

      marker.addTo(pinsGroup);
    });
  }, [
    clusters,
    visibleTracks,
    selectedResort,
    selectedTrack,
    colorMode,
    hideChairlifts,
    currentZoom,
    units
  ]);

  // Synchronized Hover Marker from Elevation/Speed Chart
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
          `<strong>${formatSpeed(speed, units, 1)}</strong> • ${formatAltitude(ele, units)}<br/><span>${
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

      {/* Floating Map Controls Overlay (Top Left & Top Right of Map) */}
      <div className="map-overlay-top-left">
        <div className="map-control-pill">
          <span className="control-label">PATH COLOR:</span>
          <button
            className={`pill-btn ${colorMode === 'speed-whistler' ? 'active' : ''}`}
            onClick={() => onChangeColorMode('speed-whistler')}
            title="Cool Blue → Cyan → Green → Yellow → Red speed heatmap (Whistler 2024 style)"
          >
            Speed (Cool)
          </button>
          <button
            className={`pill-btn ${colorMode === 'speed-parkcity' ? 'active' : ''}`}
            onClick={() => onChangeColorMode('speed-parkcity')}
            title="Warm Purple → Red → Orange → Yellow → Green speed heatmap (Park City 2022 style)"
          >
            Speed (Warm)
          </button>
          <button
            className={`pill-btn ${colorMode === 'elevation' ? 'active' : ''}`}
            onClick={() => onChangeColorMode('elevation')}
            title="Color GPS paths by mountain elevation from base to summit"
          >
            Altitude
          </button>
          <button
            className={`pill-btn ${colorMode === 'activity' ? 'active' : ''}`}
            onClick={() => onChangeColorMode('activity')}
            title="Highlight downhill ski runs vs dashed chairlift rides"
          >
            Runs vs Lifts
          </button>
          <button
            className={`pill-btn ${colorMode === 'session' ? 'active' : ''}`}
            onClick={() => onChangeColorMode('session')}
            title="Assign a distinct color to each ski day/session"
          >
            By Day
          </button>
        </div>

        <button
          className={`map-toggle-chip ${!hideChairlifts ? 'active' : ''}`}
          onClick={onToggleChairlifts}
          title="Toggle visibility of uphill chairlift segments"
        >
          {hideChairlifts ? 'Chairlifts: Hidden' : 'Chairlifts: Visible'}
        </button>
      </div>

      <div className="map-overlay-top-right">
        <div className="map-control-pill">
          <span className="control-label">BASE MAP:</span>
          <button
            className={`pill-btn ${mapLayer === 'satellite-hybrid' ? 'active' : ''}`}
            onClick={() => onChangeMapLayer('satellite-hybrid')}
          >
            Satellite + Labels
          </button>
          <button
            className={`pill-btn ${mapLayer === 'topo-terrain' ? 'active' : ''}`}
            onClick={() => onChangeMapLayer('topo-terrain')}
          >
            Topo Terrain
          </button>
          <button
            className={`pill-btn ${mapLayer === 'light-piste' ? 'active' : ''}`}
            onClick={() => onChangeMapLayer('light-piste')}
          >
            Clean Map
          </button>
          <button
            className={`pill-btn ${mapLayer === 'dark-alpine' ? 'active' : ''}`}
            onClick={() => onChangeMapLayer('dark-alpine')}
          >
            Dark Alpine
          </button>
        </div>

        <button
          className={`map-toggle-chip ${showPisteOverlay ? 'active-piste' : ''}`}
          onClick={onTogglePisteOverlay}
          title="Overlay OpenSnowMap official ski trail difficulties and chairlift lines"
        >
          🎿 Ski Trail Overlay: {showPisteOverlay ? 'ON' : 'OFF'}
        </button>
      </div>

      {/* Floating Legend */}
      <div className="map-legend-box">
        {colorMode === 'speed-whistler' && (
          <div className="legend-row">
            <span className="legend-title">Speed ({units === 'imperial' ? 'mph' : 'km/h'}):</span>
            <span className="legend-stop"><i style={{ background: '#1d4ed8' }} /> Slow</span>
            <span className="legend-stop"><i style={{ background: '#06b6d4' }} /> {units === 'imperial' ? '15' : '25'}</span>
            <span className="legend-stop"><i style={{ background: '#10b981' }} /> {units === 'imperial' ? '25' : '40'}</span>
            <span className="legend-stop"><i style={{ background: '#eab308' }} /> {units === 'imperial' ? '38' : '60'}</span>
            <span className="legend-stop"><i style={{ background: '#f97316' }} /> {units === 'imperial' ? '45' : '72'}</span>
            <span className="legend-stop"><i style={{ background: '#ef4444' }} /> Max</span>
          </div>
        )}
        {colorMode === 'speed-parkcity' && (
          <div className="legend-row">
            <span className="legend-title">Speed ({units === 'imperial' ? 'mph' : 'km/h'}):</span>
            <span className="legend-stop"><i style={{ background: '#9333ea' }} /> Lift/Slow</span>
            <span className="legend-stop"><i style={{ background: '#e11d48' }} /> {units === 'imperial' ? '12' : '20'}</span>
            <span className="legend-stop"><i style={{ background: '#f97316' }} /> {units === 'imperial' ? '20' : '32'}</span>
            <span className="legend-stop"><i style={{ background: '#facc15' }} /> {units === 'imperial' ? '28' : '45'}</span>
            <span className="legend-stop"><i style={{ background: '#22c55e' }} /> {units === 'imperial' ? '38+' : '60+'}</span>
          </div>
        )}
        {colorMode === 'elevation' && (
          <div className="legend-row">
            <span className="legend-title">Altitude:</span>
            <span className="legend-stop"><i style={{ background: '#10b981' }} /> Base</span>
            <span className="legend-stop"><i style={{ background: '#06b6d4' }} /> Lower</span>
            <span className="legend-stop"><i style={{ background: '#3b82f6' }} /> Mid</span>
            <span className="legend-stop"><i style={{ background: '#8b5cf6' }} /> Upper</span>
            <span className="legend-stop"><i style={{ background: '#f43f5e' }} /> Summit</span>
          </div>
        )}
        {colorMode === 'activity' && (
          <div className="legend-row">
            <span className="legend-title">Segment Type:</span>
            <span className="legend-stop"><i style={{ background: '#38bdf8' }} /> Downhill Ski Run</span>
            <span className="legend-stop"><i style={{ background: '#94a3b8' }} /> Chairlift / Gondola</span>
          </div>
        )}
        {colorMode === 'session' && (
          <div className="legend-row">
            <span className="legend-title">Sessions:</span>
            {SESSION_PALETTE.slice(0, 6).map((c, idx) => (
              <span key={c} className="legend-stop">
                <i style={{ background: c }} /> Day {idx + 1}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
