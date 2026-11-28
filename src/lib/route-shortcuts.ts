import { isMacPlatform } from "@/lib/platform";
import type { Route } from "@/types/navigation";

export const ROUTE_SHORTCUTS: ReadonlyArray<{ key: string; route: Route }> = [
  { key: "1", route: "overview" },
  { key: "2", route: "usage" },
  { key: "3", route: "newapi" },
  { key: "4", route: "relays" },
  { key: "5", route: "accounts" },
  { key: "6", route: "threads" },
  { key: "7", route: "imageWorkbench" },
  { key: "8", route: "mcp" },
  { key: "9", route: "skills" },
  { key: ",", route: "settings" },
];

export function formatShortcut(key: string): string {
  return isMacPlatform() ? `⌘${key}` : `Ctrl ${key}`;
}

export function routeForShortcutKey(key: string): Route | null {
  return ROUTE_SHORTCUTS.find((entry) => entry.key === key)?.route ?? null;
}

export function shortcutForRoute(route: Route): string | undefined {
  const match = ROUTE_SHORTCUTS.find((entry) => entry.route === route);
  return match ? formatShortcut(match.key) : undefined;
}
