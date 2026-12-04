import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CompactPoint, MapViewMode, SkiRunSegment, SkiTrackDataset } from '../types/gpx';
import {
  InterpolatedTrackFrame,
  PovCameraMode,
  findRunAtTime,
  interpolateTrackAtTime,
  smoothTrackPointsForPlayback
} from '../utils/povReplay';

export const OVERVIEW_PLAYBACK_SPEEDS = [1, 2, 5, 15] as const;
export const POV_PLAYBACK_SPEEDS = [0.5, 1, 2, 4, 8] as const;

export interface TrackPlaybackController {
  isPlaying: boolean;
  playbackRate: number;
  playbackTimeSec: number;
  playStartSec: number;
  playEndSec: number;
  cameraMode: PovCameraMode;
  isPovActive: boolean;
  smoothedPoints: CompactPoint[];
  liveTimeRef: React.MutableRefObject<number>;
  liveSyncMsRef: React.MutableRefObject<number>;
  playbackFrame: InterpolatedTrackFrame | null;
  activeRunAtPlayback: SkiRunSegment | null;
  availableSpeeds: readonly number[];
  canPlay: boolean;
  togglePlay: () => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  seekTo: (timeSec: number) => void;
  setCameraMode: (mode: PovCameraMode) => void;
  startPovReplay: (mode?: 'pov' | 'chase') => void;
  unlockCamera: () => void;
  exitPovReplay: () => void;
  stopPlayback: () => void;
  queueAutoPovOnNextRun: (mode?: 'pov' | 'chase') => void;
}

interface UseTrackPlaybackOptions {
  activeTrack: SkiTrackDataset | null;
  activeRun: SkiRunSegment | null;
  useUnfiltered: boolean;
  mapViewMode: MapViewMode;
  onChangeMapViewMode: (mode: MapViewMode) => void;
}

export function useTrackPlayback({
  activeTrack,
  activeRun,
  useUnfiltered,
  mapViewMode,
  onChangeMapViewMode
}: UseTrackPlaybackOptions): TrackPlaybackController {
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(5);
  const [playbackTimeSec, setPlaybackTimeSec] = useState<number>(0);
  const [hasStarted, setHasStarted] = useState<boolean>(false);
  const [cameraMode, setCameraModeState] = useState<PovCameraMode>('free');

  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);
  const pendingAutoPovRef = useRef<'pov' | 'chase' | null>(null);

  const points = activeTrack?.points || [];
  const smoothedPoints = useMemo(() => smoothTrackPointsForPlayback(points, 3.0), [points]);
  const runs = activeTrack?.runs || [];
  const canPlay = points.length >= 2;

  const playStartSec = activeRun ? activeRun.startTimeOffsetSec : (points[0]?.[5] ?? 0);
  const playEndSec = activeRun
    ? activeRun.endTimeOffsetSec
    : (points[points.length - 1]?.[5] ?? Math.max(1, activeTrack?.durationSec ?? 1));

  const liveTimeRef = useRef<number>(playStartSec);
  const liveSyncMsRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : 0);

  const is3DView = mapViewMode === '3d' || mapViewMode === 'alpine';
  const isPovActive = is3DView && cameraMode !== 'free';
  const availableSpeeds = isPovActive ? POV_PLAYBACK_SPEEDS : OVERVIEW_PLAYBACK_SPEEDS;

  // Reset playback when switching tracks or filtered/raw mode
  useEffect(() => {
    setIsPlaying(false);
    setHasStarted(false);
    setCameraModeState('free');
    setPlaybackTimeSec(playStartSec);
    liveTimeRef.current = playStartSec;
    liveSyncMsRef.current = performance.now();
    pendingAutoPovRef.current = null;
  }, [activeTrack?.id, useUnfiltered]);

  // Reset or auto-start POV when switching selected run
  useEffect(() => {
    setPlaybackTimeSec(playStartSec);
    liveTimeRef.current = playStartSec;
    liveSyncMsRef.current = performance.now();
    if (pendingAutoPovRef.current && points.length >= 2) {
      const mode = pendingAutoPovRef.current;
      pendingAutoPovRef.current = null;
      if (!is3DView) {
        onChangeMapViewMode('3d');
      }
      setCameraModeState(mode);
      setPlaybackRate((prev) => (POV_PLAYBACK_SPEEDS.includes(prev as 0.5 | 1 | 2 | 4 | 8) ? prev : 2));
      setHasStarted(true);
      setIsPlaying(true);
    } else {
      setIsPlaying(false);
      setHasStarted(false);
    }
  }, [activeRun?.runNumber, playStartSec]);

  // If user switches from 3D/Alpine to 2D, drop POV camera lock
  useEffect(() => {
    if (!is3DView && cameraMode !== 'free') {
      setCameraModeState('free');
    }
  }, [is3DView, cameraMode]);

  // High-frequency requestAnimationFrame playback loop
  useEffect(() => {
    if (!isPlaying || points.length < 2) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    lastFrameRef.current = performance.now();
    // In POV/Chase mode, 1x = true real-time skiing; in 2D/Free overview, 1x = 8x real-time for fast full-day review
    const baseMultiplier = isPovActive ? 1 : 8;

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (now - lastFrameRef.current) / 1000));
      lastFrameRef.current = now;

      setPlaybackTimeSec((prev) => {
        const next = prev + dtSec * playbackRate * baseMultiplier;
        if (next >= playEndSec) {
          liveTimeRef.current = playEndSec;
          liveSyncMsRef.current = now;
          setIsPlaying(false);
          return playEndSec;
        }
        liveTimeRef.current = next;
        liveSyncMsRef.current = now;
        return next;
      });

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying, playbackRate, isPovActive, playEndSec, points.length]);

  const playbackFrame = useMemo(() => {
    if (smoothedPoints.length === 0) return null;
    if (!isPlaying && !hasStarted && cameraMode === 'free') return null;
    const lookAheadM = cameraMode === 'pov' ? 85 : 75;
    return interpolateTrackAtTime(smoothedPoints, playbackTimeSec, lookAheadM);
  }, [smoothedPoints, playbackTimeSec, isPlaying, hasStarted, cameraMode]);

  const activeRunAtPlayback = useMemo(() => {
    if (!playbackFrame) return activeRun;
    return findRunAtTime(runs, playbackFrame.timeOffsetSec);
  }, [runs, playbackFrame, activeRun]);

  const togglePlay = useCallback(() => {
    if (!canPlay) return;
    setIsPlaying((prev) => {
      if (prev) return false;
      setHasStarted(true);
      setPlaybackTimeSec((cur) => {
        const next = cur >= playEndSec - 0.5 ? playStartSec : cur;
        liveTimeRef.current = next;
        liveSyncMsRef.current = performance.now();
        return next;
      });
      return true;
    });
  }, [canPlay, playStartSec, playEndSec]);

  const seekTo = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(playStartSec, Math.min(playEndSec, timeSec));
      setIsPlaying(false);
      setHasStarted(true);
      liveTimeRef.current = clamped;
      liveSyncMsRef.current = performance.now();
      setPlaybackTimeSec(clamped);
    },
    [playStartSec, playEndSec]
  );

  const setCameraMode = useCallback(
    (mode: PovCameraMode) => {
      if (mode !== 'free') {
        if (!is3DView) {
          onChangeMapViewMode('3d');
        }
        setPlaybackRate((prev) =>
          POV_PLAYBACK_SPEEDS.includes(prev as 0.5 | 1 | 2 | 4 | 8) ? prev : 2
        );
        setHasStarted(true);
      } else {
        setPlaybackRate((prev) =>
          OVERVIEW_PLAYBACK_SPEEDS.includes(prev as 1 | 2 | 5 | 15) ? prev : 5
        );
      }
      setCameraModeState(mode);
    },
    [is3DView, onChangeMapViewMode]
  );

  const startPovReplay = useCallback(
    (mode: 'pov' | 'chase' = 'pov') => {
      if (!canPlay) return;
      if (!is3DView) {
        onChangeMapViewMode('3d');
      }
      setCameraModeState(mode);
      setPlaybackRate((prev) =>
        POV_PLAYBACK_SPEEDS.includes(prev as 0.5 | 1 | 2 | 4 | 8) ? prev : 2
      );
      setHasStarted(true);
      setPlaybackTimeSec((cur) => {
        const next = cur < playStartSec || cur >= playEndSec - 0.5 ? playStartSec : cur;
        liveTimeRef.current = next;
        liveSyncMsRef.current = performance.now();
        return next;
      });
      setIsPlaying(true);
    },
    [canPlay, mapViewMode, onChangeMapViewMode, playStartSec, playEndSec]
  );

  const unlockCamera = useCallback(() => {
    setCameraModeState('free');
  }, []);

  const exitPovReplay = useCallback(() => {
    setIsPlaying(false);
    setCameraModeState('free');
    setPlaybackRate((prev) =>
      OVERVIEW_PLAYBACK_SPEEDS.includes(prev as 1 | 2 | 5 | 15) ? prev : 5
    );
  }, []);

  const stopPlayback = useCallback(() => {
    setIsPlaying(false);
    setHasStarted(false);
    setCameraModeState('free');
  }, []);

  const queueAutoPovOnNextRun = useCallback((mode: 'pov' | 'chase' = 'pov') => {
    pendingAutoPovRef.current = mode;
  }, []);

  return {
    isPlaying,
    playbackRate,
    playbackTimeSec,
    playStartSec,
    playEndSec,
    cameraMode,
    isPovActive,
    smoothedPoints,
    liveTimeRef,
    liveSyncMsRef,
    playbackFrame,
    activeRunAtPlayback,
    availableSpeeds,
    canPlay,
    togglePlay,
    setIsPlaying,
    setPlaybackRate,
    seekTo,
    setCameraMode,
    startPovReplay,
    unlockCamera,
    exitPovReplay,
    stopPlayback,
    queueAutoPovOnNextRun
  };
}
