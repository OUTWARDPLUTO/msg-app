import { useState, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';

/**
 * Returns true on web viewports at or above `minWidth` px.
 * Always returns false on native Capacitor (iOS / Android) builds so phone UX never changes.
 */
export function useIsDesktop(minWidth = 900) {
  const isNative = Capacitor.isNativePlatform();
  const getMatch = () => {
    if (isNative || typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia(`(min-width: ${minWidth}px)`).matches;
  };

  const [matches, setMatches] = useState(getMatch);

  useEffect(() => {
    if (isNative || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(`(min-width: ${minWidth}px)`);
    const onChange = (e) => setMatches(e.matches);
    setMatches(mq.matches);
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange);
      else mq.removeListener(onChange);
    };
  }, [minWidth, isNative]);

  return matches;
}

export function useIsWide() {
  return useIsDesktop(1240);
}
