import { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  Search,
  LayoutDashboard,
  Wallet,
  FileCode2,
  Server,
  Sparkles,
  Wrench,
  Settings,
  Sun,
  Moon,
  FolderOpen,
  RotateCw,
  Terminal,
  MessagesSquare,
  ArrowRight,
  ShieldCheck,
  UsersRound,
  ChartColumn,
  RadioTower,
  Image as ImageIcon,
  X,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { toast } from "@/hooks/use-toast";
import { shortcutForRoute } from "@/lib/route-shortcuts";
import type { Route } from "@/types/navigation";
import type { CoreEnvelope, CoreSnapshotPayload, McpLibraryView, SkillLibraryView } from "@/types";
import { queryKeys } from "@/lib/query-keys";
import { formatInvokeError } from "@/lib/invoke-error";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: (route: Route) => void;
  onThemeToggle: () => void;
  isDarkMode: boolean;
}

type CategoryId = "navigation" | "actions" | "mcp" | "skills";
type CategoryFilter = "all" | CategoryId;

interface CommandItem {
  id: string;
  title: string;
  subtitle?: string;
  keywords?: string;
  icon: React.ElementType;
  category: CategoryId;
  shortcut?: string;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  onNavigate,
  onThemeToggle,
  isDarkMode,
}: CommandPaletteProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>("all");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Reset search state on open
  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveCategory("all");
      setSelectedIndex(0);
      const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  // Cached workspace data for paths, MCP servers, and skills
  const snapshotData = queryClient.getQueryData<CoreEnvelope<CoreSnapshotPayload>>(queryKeys.runtimeStateDisplay);
  const codexHome = snapshotData?.data.status.paths.codexHome ?? "";
  const sessionsPath = snapshotData?.data.status.paths.sessionsPath ?? "";
  const mcpServers = queryClient.getQueryData<McpLibraryView>(queryKeys.mcpServers)?.servers ?? [];
  const skillsList = queryClient.getQueryData<SkillLibraryView>(queryKeys.skillLibrary)?.skills ?? [];

  const handleOpenPath = async (path: string, label: string) => {
    if (!path) return;
    try {
      await api.openPath(path);
      toast({ title: t("spotlight.actions.pathOpened", { label }), variant: "default" });
    } catch (err) {
      toast({ title: t("common.error"), description: formatInvokeError(err), variant: "destructive" });
    }
  };

  const handleRestartCodex = async () => {
    try {
      await api.targets.restart("codex");
      toast({ title: t("spotlight.actions.restartCodexSent"), variant: "default" });
    } catch (err) {
      toast({ title: t("common.error"), description: formatInvokeError(err), variant: "destructive" });
    }
  };

  const allItems = useMemo<CommandItem[]>(() => {
    const go = (route: Route) => () => {
      onNavigate(route);
      onOpenChange(false);
    };

    const items: CommandItem[] = [
      // Navigation (ordered to match sidebar)
      {
        id: "nav-overview",
        title: t("nav.overview"),
        subtitle: t("spotlight.nav.overview"),
        keywords: "overview dashboard home 工作台 总览",
        icon: LayoutDashboard,
        category: "navigation",
        shortcut: shortcutForRoute("overview"),
        onSelect: go("overview"),
      },
      {
        id: "nav-usage",
        title: t("nav.usage"),
        subtitle: t("nav.usageHint"),
        keywords: "usage cost token analytics 用量 费用 统计",
        icon: ChartColumn,
        category: "navigation",
        shortcut: shortcutForRoute("usage"),
        onSelect: go("usage"),
      },
      {
        id: "nav-newapi",
        title: t("newapi.title"),
        subtitle: t("nav.newapiHint"),
        keywords: "router inject proxy gateway 接入 路由 代理",
        icon: Wallet,
        category: "navigation",
        shortcut: shortcutForRoute("newapi"),
        onSelect: go("newapi"),
      },
      {
        id: "nav-relays",
        title: t("newapi.providersSection"),
        subtitle: t("nav.relaysHint"),
        keywords: "relays providers models 中转 供应商 模型",
        icon: RadioTower,
        category: "navigation",
        shortcut: shortcutForRoute("relays"),
        onSelect: go("relays"),
      },
      {
        id: "nav-accounts",
        title: t("nav.accounts"),
        subtitle: t("nav.accountsHint"),
        keywords: "accounts oauth quota codex 账号 额度",
        icon: UsersRound,
        category: "navigation",
        shortcut: shortcutForRoute("accounts"),
        onSelect: go("accounts"),
      },
      {
        id: "nav-threads",
        title: t("nav.threads"),
        subtitle: t("spotlight.nav.threads"),
        keywords: "threads conversations sessions 对话 会话 导出",
        icon: MessagesSquare,
        category: "navigation",
        shortcut: shortcutForRoute("threads"),
        onSelect: go("threads"),
      },
      {
        id: "nav-imageWorkbench",
        title: t("image.title"),
        subtitle: t("spotlight.nav.imageWorkbench"),
        keywords: "image studio ink gallery 丹青 生图 画册 提示词",
        icon: ImageIcon,
        category: "navigation",
        shortcut: shortcutForRoute("imageWorkbench"),
        onSelect: go("imageWorkbench"),
      },
      {
        id: "nav-customInstructions",
        title: t("nav.customInstructions"),
        subtitle: t("spotlight.nav.customInstructions"),
        keywords: "instructions agents claude.md 自定义 指令 模板",
        icon: FileCode2,
        category: "navigation",
        onSelect: go("customInstructions"),
      },
      {
        id: "nav-mcp",
        title: t("nav.mcp"),
        subtitle: t("spotlight.nav.mcp"),
        keywords: "mcp servers tools stdio http sse",
        icon: Server,
        category: "navigation",
        shortcut: shortcutForRoute("mcp"),
        onSelect: go("mcp"),
      },
      {
        id: "nav-skills",
        title: t("nav.skills"),
        subtitle: t("spotlight.nav.skills"),
        keywords: "skills plugins 技能 插件 备份",
        icon: Sparkles,
        category: "navigation",
        shortcut: shortcutForRoute("skills"),
        onSelect: go("skills"),
      },
      {
        id: "nav-maintenance",
        title: t("nav.maintenance"),
        subtitle: t("spotlight.nav.maintenance"),
        keywords: "maintenance diagnose memory clean 维护 诊断 清理",
        icon: Wrench,
        category: "navigation",
        onSelect: go("maintenance"),
      },
      {
        id: "nav-settings",
        title: t("nav.settings"),
        subtitle: t("spotlight.nav.settings"),
        keywords: "settings theme wallpaper proxy language 设置 主题 壁纸 代理",
        icon: Settings,
        category: "navigation",
        shortcut: shortcutForRoute("settings"),
        onSelect: go("settings"),
      },

      // Quick actions
      {
        id: "act-restart-codex",
        title: t("spotlight.actions.restartCodex"),
        subtitle: t("spotlight.actions.restartCodexDesc"),
        keywords: "restart codex reload 重启",
        icon: RotateCw,
        category: "actions",
        onSelect: () => {
          void handleRestartCodex();
          onOpenChange(false);
        },
      },
      {
        id: "act-open-codex-home",
        title: t("spotlight.actions.openCodexHome"),
        subtitle: codexHome || t("spotlight.actions.openCodexHomeFallback"),
        keywords: "folder finder explorer .codex 目录",
        icon: FolderOpen,
        category: "actions",
        onSelect: () => {
          void handleOpenPath(codexHome, t("spotlight.actions.openCodexHome"));
          onOpenChange(false);
        },
      },
      {
        id: "act-open-sessions",
        title: t("spotlight.actions.openSessions"),
        subtitle: sessionsPath || t("spotlight.actions.openSessionsFallback"),
        keywords: "sessions logs folder 会话 日志",
        icon: FolderOpen,
        category: "actions",
        onSelect: () => {
          void handleOpenPath(sessionsPath, t("spotlight.actions.openSessions"));
          onOpenChange(false);
        },
      },
      {
        id: "act-toggle-theme",
        title: isDarkMode ? t("spotlight.actions.switchToLight") : t("spotlight.actions.switchToDark"),
        subtitle: t("spotlight.actions.toggleThemeDesc"),
        keywords: "theme dark light mode 主题 深色 浅色",
        icon: isDarkMode ? Sun : Moon,
        category: "actions",
        onSelect: () => {
          onThemeToggle();
          onOpenChange(false);
        },
      },
      {
        id: "act-diagnose",
        title: t("spotlight.actions.diagnose"),
        subtitle: t("spotlight.actions.diagnoseDesc"),
        keywords: "diagnose health check 诊断 检查",
        icon: ShieldCheck,
        category: "actions",
        onSelect: go("maintenance"),
      },
    ];

    mcpServers.forEach((server) => {
      items.push({
        id: `mcp-${server.name}`,
        title: `MCP: ${server.name}`,
        subtitle: [
          server.spec.transport.toUpperCase(),
          server.cells.filter((cell) => cell.on).map((cell) => t(`mcp.apps.${cell.app}`)).join(" / ") || t("mcp.state.off"),
          server.spec.command || server.spec.url,
        ]
          .filter(Boolean)
          .join(" · "),
        icon: Terminal,
        category: "mcp",
        onSelect: go("mcp"),
      });
    });

    skillsList.forEach((skill) => {
      items.push({
        id: `skill-${skill.name}`,
        title: `Skill: ${skill.title || skill.name}`,
        subtitle: skill.description || skill.path,
        icon: Sparkles,
        category: "skills",
        onSelect: go("skills"),
      });
    });

    return items;
  }, [t, onNavigate, onOpenChange, isDarkMode, onThemeToggle, codexHome, sessionsPath, mcpServers, skillsList]);

  const queryMatches = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return allItems;
    return allItems.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.subtitle && item.subtitle.toLowerCase().includes(q)) ||
        (item.keywords && item.keywords.toLowerCase().includes(q)),
    );
  }, [allItems, query]);

  const filteredItems = useMemo(() => {
    if (activeCategory === "all") return queryMatches;
    return queryMatches.filter((item) => item.category === activeCategory);
  }, [queryMatches, activeCategory]);

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: queryMatches.length,
      navigation: 0,
      actions: 0,
      mcp: 0,
      skills: 0,
    };
    for (const item of queryMatches) {
      counts[item.category]++;
    }
    return counts;
  }, [queryMatches]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, activeCategory]);

  // Keep the keyboard-focused item visible inside the scroll viewport
  useEffect(() => {
    if (!open || filteredItems.length === 0) return;
    const activeNode = listRef.current?.querySelector<HTMLElement>(`#command-item-${selectedIndex}`);
    activeNode?.scrollIntoView({ block: "nearest" });
  }, [open, selectedIndex, filteredItems.length]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filteredItems.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % filteredItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      setSelectedIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setSelectedIndex(filteredItems.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      filteredItems[selectedIndex]?.onSelect();
    }
  };

  const categories = useMemo(() => {
    const map = new Map<CategoryId, { id: CategoryId; label: string; items: CommandItem[] }>();
    filteredItems.forEach((item) => {
      if (!map.has(item.category)) {
        map.set(item.category, {
          id: item.category,
          label: t(`spotlight.categories.${item.category}`),
          items: [],
        });
      }
      map.get(item.category)!.items.push(item);
    });
    return Array.from(map.values());
  }, [filteredItems, t]);

  const filterTabs: CategoryFilter[] = ["all", "navigation", "actions", "mcp", "skills"].filter(
    (id): id is CategoryFilter =>
      id === "all" || id === "navigation" || id === "actions" || categoryCounts[id as CategoryId] > 0,
  );

  let globalIndexCounter = 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideCloseButton
        className="spotlight-shell max-w-xl gap-0 overflow-hidden rounded-[22px] border-border/80 bg-card/95 p-0 shadow-[0_28px_70px_-20px_rgba(0,0,0,0.45)] backdrop-blur-2xl"
      >
        <DialogTitle className="sr-only">{t("spotlight.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("spotlight.description")}</DialogDescription>

        {/* Search Input Bar */}
        <div className="relative flex items-center gap-3 border-b border-border/70 px-4 py-3.5">
          <Search className="h-[18px] w-[18px] shrink-0 text-primary/80" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            role="combobox"
            aria-expanded
            aria-controls="command-palette-list"
            aria-activedescendant={filteredItems.length > 0 ? `command-item-${selectedIndex}` : undefined}
            aria-label={t("spotlight.placeholder")}
            placeholder={t("spotlight.placeholder")}
            className="flex-1 bg-transparent text-[14px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label={t("spotlight.clearSearch")}
              className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <kbd className="hidden h-5 items-center rounded-md border border-border/70 bg-muted/60 px-1.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline-flex">
            ESC
          </kbd>
        </div>

        {/* Category Filter Strip */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-border/50 bg-muted/20 px-3 py-2 scrollbar-hide">
          {filterTabs.map((id) => {
            const active = activeCategory === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setActiveCategory(id);
                  inputRef.current?.focus();
                }}
                aria-pressed={active}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-all",
                  active
                    ? "bg-primary/[0.12] text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.22)]"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                )}
              >
                <span>{t(`spotlight.categories.${id}`)}</span>
                <span className={cn("font-mono text-[10px] tabular-nums", active ? "text-primary/80" : "opacity-60")}>
                  {categoryCounts[id]}
                </span>
              </button>
            );
          })}
        </div>

        {/* Results List */}
        <div
          ref={listRef}
          id="command-palette-list"
          role="listbox"
          className="max-h-[380px] space-y-3 overflow-y-auto p-2"
        >
          {filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl bg-muted/60 text-muted-foreground/60">
                <Search className="h-4 w-4" />
              </div>
              <p className="text-sm font-medium text-foreground/85">
                {t("spotlight.empty", { query })}
              </p>
              <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                {t("spotlight.emptyHint")}
              </p>
            </div>
          ) : (
            categories.map((cat) => (
              <div key={cat.id} role="group" aria-label={cat.label} className="space-y-0.5">
                <div
                  aria-hidden
                  className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/75"
                >
                  {cat.label}
                </div>
                {cat.items.map((item) => {
                  const itemIndex = globalIndexCounter++;
                  const isSelected = itemIndex === selectedIndex;
                  const Icon = item.icon;

                  return (
                    <div
                      key={item.id}
                      id={`command-item-${itemIndex}`}
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => item.onSelect()}
                      onMouseEnter={() => setSelectedIndex(itemIndex)}
                      className={cn(
                        "group/item flex cursor-pointer items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-sm transition-colors duration-100",
                        isSelected
                          ? "bg-primary text-primary-foreground shadow-[0_8px_20px_-10px_hsl(var(--primary)/0.75)]"
                          : "text-foreground/90 hover:bg-muted/60",
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <div
                          className={cn(
                            "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset transition-colors",
                            isSelected
                              ? "bg-primary-foreground/15 text-primary-foreground ring-primary-foreground/25"
                              : "bg-muted/80 text-muted-foreground ring-border/60",
                          )}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium leading-snug">{item.title}</div>
                          {item.subtitle && (
                            <div
                              className={cn(
                                "mt-0.5 truncate text-[11px] leading-snug",
                                isSelected ? "text-primary-foreground/80" : "text-muted-foreground",
                              )}
                            >
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                      </div>

                      {item.shortcut ? (
                        <kbd
                          className={cn(
                            "inline-flex h-5 shrink-0 items-center rounded-md px-1.5 font-mono text-[10px] font-medium",
                            isSelected
                              ? "bg-primary-foreground/20 text-primary-foreground"
                              : "border border-border/60 bg-muted/70 text-muted-foreground",
                          )}
                        >
                          {item.shortcut}
                        </kbd>
                      ) : isSelected ? (
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-primary-foreground/85" />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer Info Bar */}
        <div className="flex items-center justify-between border-t border-border/60 bg-muted/25 px-4 py-2 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border/60 bg-card px-1 font-mono text-[10px]">↑</kbd>
              <kbd className="rounded border border-border/60 bg-card px-1 font-mono text-[10px]">↓</kbd>
              <span>{t("spotlight.footer.navigate")}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border/60 bg-card px-1 font-mono text-[10px]">↵</kbd>
              <span>{t("spotlight.footer.confirm")}</span>
            </span>
          </div>
          <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground/80">
            {t("spotlight.footer.results", { count: filteredItems.length })}
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
