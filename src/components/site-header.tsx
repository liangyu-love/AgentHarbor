import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import { Search, Sun, Moon, FolderOpen } from "lucide-react";
import { isMacPlatform } from "@/lib/platform";
import { formatShortcut } from "@/lib/route-shortcuts";
import { api } from "@/lib/api";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { queryKeys } from "@/lib/query-keys";
import { formatInvokeError } from "@/lib/invoke-error";
import { CLIENTS, useRoutingLinks } from "@/components/newapi/use-routing-links";
import type { Route } from "@/types/navigation";

interface SiteHeaderProps {
  title: string;
  onNavigate?: (route: Route) => void;
  onOpenSpotlight?: () => void;
  onThemeToggle?: () => void;
  isDarkMode?: boolean;
  hasCustomBackground?: boolean;
}

export function SiteHeader({
  title,
  onNavigate,
  onOpenSpotlight,
  onThemeToggle,
  isDarkMode,
  hasCustomBackground,
}: SiteHeaderProps) {
  const { t } = useTranslation();
  const newapi = useQuery({
    queryKey: queryKeys.providers,
    queryFn: api.providers.loadState,
    staleTime: 5000,
  });

  const snapshot = useQuery({
    queryKey: queryKeys.runtimeStateDisplay,
    queryFn: () => api.loadSnapshot(true),
    staleTime: 10000,
  });

  const { links } = useRoutingLinks(newapi.data?.router);
  const routeState = !newapi.data?.proxyRunning
    ? "stopped"
    : CLIENTS.some((client) => links[client] === "routed")
      ? "routing"
      : "listening";
  const routeLabel = t(
    routeState === "routing"
      ? "newapi.topology.hubRouting"
      : routeState === "listening"
        ? "newapi.topology.hubListening"
        : "newapi.topology.hubStopped",
  );
  const codexHome = snapshot.data?.data.status.paths.codexHome ?? "";
  const isMac = isMacPlatform();
  const spotlightShortcut = formatShortcut("K");

  const handleOpenCodexHome = async () => {
    if (!codexHome) return;
    try {
      await api.openPath(codexHome);
      toast({ title: t("header.codexHomeOpened"), variant: "default" });
    } catch (err) {
      toast({ title: t("header.openFailed"), description: formatInvokeError(err), variant: "destructive" });
    }
  };

  return (
    <header
      // "deep": the title and empty stretches drag the window too; buttons and the search stay clickable.
      data-tauri-drag-region={isMac ? "deep" : undefined}
      className={cn(
        "flex h-12 shrink-0 items-center justify-between gap-3 border-b px-4 transition-colors",
        hasCustomBackground
          ? "wallpaper-bar border-border/50"
          : "border-border/70 bg-background/95 backdrop-blur-md",
      )}
    >
      {/* Left: Sidebar toggle + Title */}
      <div className="flex min-w-0 items-center gap-2">
        <SidebarTrigger
          data-tauri-no-drag
          className="-ml-1 text-muted-foreground hover:text-foreground"
        />
        <Separator orientation="vertical" className="mr-1 !h-4" />
        <h1 className="truncate font-display text-[14.5px] font-semibold tracking-tight text-foreground/90">
          {title}
        </h1>
      </div>

      {/* Center: Spotlight Search Trigger */}
      {onOpenSpotlight && (
        <button
          type="button"
          data-tauri-no-drag
          onClick={onOpenSpotlight}
          className="app-search-trigger group hidden w-full max-w-xs cursor-pointer items-center justify-between gap-2 rounded-xl border border-border/80 bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground shadow-2xs transition-all hover:border-primary/40 hover:bg-muted/80 hover:text-foreground md:flex"
          title={t("header.searchTitle", { shortcut: spotlightShortcut })}
          aria-label={t("header.searchAria")}
        >
          <div className="flex items-center gap-2 truncate">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
            <span className="truncate">{t("header.searchPlaceholder")}</span>
          </div>
          <kbd className="inline-flex h-4.5 shrink-0 items-center rounded-md border border-border/60 bg-card px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
            {spotlightShortcut}
          </kbd>
        </button>
      )}

      {/* Right: Unified Router Status Pill & Quick Tools */}
      <div data-tauri-no-drag className="flex shrink-0 items-center gap-1.5">
        {onOpenSpotlight && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-8 w-8 text-muted-foreground hover:text-foreground md:hidden"
            onClick={onOpenSpotlight}
            title={t("header.searchTitle", { shortcut: spotlightShortcut })}
            aria-label={t("header.searchAria")}
          >
            <Search className="h-4 w-4" />
          </Button>
        )}

        {newapi.data && (
          <button
            type="button"
            onClick={() => onNavigate?.("newapi")}
            aria-label={t("header.routerStatusAria", { status: routeLabel })}
            title={t("header.routerStatusAria", { status: routeLabel })}
            className={cn(
              "hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex",
              routeState === "routing"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-400"
                : routeState === "listening"
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
                  : "border-border/80 bg-muted/50 text-muted-foreground hover:border-border hover:text-foreground",
            )}
          >
            <span className="relative flex h-2 w-2">
              {routeState === "routing" && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75 motion-reduce:animate-none" />
              )}
              <span
                className={cn(
                  "relative inline-flex h-2 w-2 rounded-full",
                  routeState === "routing"
                    ? "bg-emerald-500"
                    : routeState === "listening"
                      ? "bg-amber-500"
                      : "bg-muted-foreground/45",
                )}
              />
            </span>
            <span>{routeLabel}</span>
          </button>
        )}

        {codexHome && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            onClick={handleOpenCodexHome}
            title={t("header.openCodexHome")}
            aria-label={t("header.openCodexHome")}
          >
            <FolderOpen className="h-4 w-4" />
          </Button>
        )}

        {/* Sidebar carries the desktop theme switch; keep a mobile shortcut here when the sidebar is hidden. */}
        {onThemeToggle && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-8 w-8 text-muted-foreground transition-transform hover:text-foreground active:scale-95 md:hidden"
            onClick={onThemeToggle}
            title={isDarkMode ? t("header.switchToLight") : t("header.switchToDark")}
            aria-label={isDarkMode ? t("header.switchToLight") : t("header.switchToDark")}
          >
            {isDarkMode ? (
              <Sun className="h-4 w-4 rotate-0 transition-transform duration-300 hover:rotate-45" />
            ) : (
              <Moon className="h-4 w-4 -rotate-12 transition-transform duration-300 hover:rotate-0" />
            )}
          </Button>
        )}
      </div>
    </header>
  );
}
