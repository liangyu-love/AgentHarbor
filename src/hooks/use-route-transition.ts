import { useCallback, useEffect, useRef, useState } from "react";

type RouteStage = "active" | "exiting" | "idle";

interface UseRouteTransitionOptions {
  durationMs?: number;
  /** Pages kept mounted, the current one included; older ones unmount and their data stays in the query cache. */
  keep?: number;
}

export function useRouteTransition<T extends string>(
  route: T,
  options?: UseRouteTransitionOptions,
) {
  const durationMs = options?.durationMs ?? 240;
  // Never fewer than two: the page fading out stays until its exit ends.
  const keep = Math.max(2, options?.keep ?? 3);
  const previousRouteRef = useRef(route);
  // Most recent first.
  const [mountedRoutes, setMountedRoutes] = useState<T[]>([route]);
  const [exitingRoute, setExitingRoute] = useState<T | null>(null);

  useEffect(() => {
    setMountedRoutes((prev) => [route, ...prev.filter((candidate) => candidate !== route)].slice(0, keep));
  }, [keep, route]);

  useEffect(() => {
    const previous = previousRouteRef.current;
    if (previous === route) return;

    setExitingRoute(previous);
    previousRouteRef.current = route;

    const timeoutId = window.setTimeout(() => {
      setExitingRoute((current) => (current === previous ? null : current));
    }, durationMs);

    return () => window.clearTimeout(timeoutId);
  }, [durationMs, route]);

  const getStage = useCallback(
    (candidate: T): RouteStage => {
      if (candidate === route) return "active";
      if (candidate === exitingRoute) return "exiting";
      return "idle";
    },
    [exitingRoute, route],
  );

  return {
    mountedRoutes,
    getStage,
  };
}
