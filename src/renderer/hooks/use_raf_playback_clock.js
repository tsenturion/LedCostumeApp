import { useCallback, useEffect, useRef, useState } from 'react';

function useRafPlaybackClock() {
  const requestIdRef = useRef(null);
  const playbackDurationRef = useRef(0);
  const playbackOffsetRef = useRef(0);

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const stop = useCallback(() => {
    if (requestIdRef.current) {
      cancelAnimationFrame(requestIdRef.current);
      requestIdRef.current = null;
    }
  }, []);

  const reset = useCallback(() => {
    stop();
    playbackDurationRef.current = 0;
    playbackOffsetRef.current = 0;
    setCurrentTime(0);
    setIsPlaying(false);
  }, [stop]);

  const start = useCallback(
    (durationMs, initialOffset = 0) => {
      stop();
      playbackDurationRef.current = durationMs;
      playbackOffsetRef.current = initialOffset;
      setIsPlaying(true);

      const startedAt = Date.now();
      const updateFrame = () => {
        const elapsed = initialOffset + (Date.now() - startedAt);
        if (elapsed >= durationMs) {
          playbackOffsetRef.current = durationMs;
          setCurrentTime(durationMs);
          setIsPlaying(false);
          requestIdRef.current = null;
          return;
        }

        playbackOffsetRef.current = elapsed;
        setCurrentTime(elapsed);
        requestIdRef.current = requestAnimationFrame(updateFrame);
      };

      requestIdRef.current = requestAnimationFrame(updateFrame);
    },
    [stop],
  );

  const pause = useCallback(() => {
    stop();
    setIsPlaying(false);
  }, [stop]);

  const seek = useCallback((nextTimeMs) => {
    const duration = playbackDurationRef.current;
    if (duration <= 0) {
      return;
    }

    const clampedTime = Math.max(
      0,
      Math.min(duration, Number(nextTimeMs) || 0),
    );
    playbackOffsetRef.current = clampedTime;
    setCurrentTime(clampedTime);
  }, []);

  const resume = useCallback(() => {
    const duration = playbackDurationRef.current;
    const offset = playbackOffsetRef.current;
    if (duration <= 0 || offset >= duration) {
      return;
    }
    start(duration, offset);
  }, [start]);

  const toggle = useCallback(() => {
    if (isPlaying) {
      pause();
      return;
    }
    resume();
  }, [isPlaying, pause, resume]);

  useEffect(
    () => () => {
      stop();
      setIsPlaying(false);
    },
    [stop],
  );

  return {
    currentTime,
    isPlaying,
    start,
    stop,
    pause,
    seek,
    resume,
    toggle,
    reset,
  };
}

export default useRafPlaybackClock;
