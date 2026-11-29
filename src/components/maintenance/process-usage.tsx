import { useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Activity, ChevronRight, Search } from "lucide-react";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { BentoCard } from "@/components/ui/bento-card";
import { PageActiveContext } from "@/components/layout/page-stage";
import type { ProcessGroup } from "@/types";

const PREFIX = "maintenance.processes.";
const SHOWN = 10;
const MIB = 1024 ** 2;

type Sort = "memory" | "cpu";

function formatMemory(bytes: number): string {
  const gib = bytes / 1024 ** 3;
  if (gib >= 1) return `${gib.toFixed(1)} GB`;
  const mib = bytes / MIB;
  return mib >= 10 ? `${Math.round(mib)} MB` : `${mib.toFixed(1)} MB`;
}

const formatCpu = (cpu: number) => `${cpu >= 10 ? cpu.toFixed(0) : cpu.toFixed(1)}%`;

/** What each program uses now, its helpers counted with it, as Activity Monitor and Task Manager show. */
export function ProcessUsage() {
  const { t } = useTranslation();
  // Sampling every process costs a little; follow only while the page is on screen.
  const pageActive = useContext(PageActiveContext);
  const usage = useQuery({ queryKey: queryKeys.processUsage, queryFn: api.memory.processes, refetchInterval: pageActive ? 3000 : false, retry: false });
  const [sort, setSort] = useState<Sort>("memory");
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = (usage.data?.groups ?? []).filter(group => !needle
      || group.name.toLowerCase().includes(needle)
      || group.processes.some(process => process.name.toLowerCase().includes(needle) || String(process.pid) === needle));
    return [...list].sort((a, b) => sort === "cpu" ? b.cpu - a.cpu || b.memory - a.memory : b.memory - a.memory || b.cpu - a.cpu);
  }, [usage.data, sort, query]);

  if (!usage.data?.supported) return null;
  const shown = all || query ? groups : groups.slice(0, SHOWN);
  const heaviest = Math.max(1, ...shown.map(group => sort === "cpu" ? group.cpu : group.memory));
  const totals = usage.data.groups.reduce((sum, group) => ({ memory: sum.memory + group.memory, cpu: sum.cpu + group.cpu }), { memory: 0, cpu: 0 });

  return (
    <BentoCard className="p-5 sm:col-span-2" data-process-usage>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/15">
          <Activity className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <span className="text-[15px] font-semibold tracking-tight">{t(PREFIX + "title")}</span>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {t(PREFIX + "summary", { programs: usage.data.groups.length, memory: formatMemory(totals.memory), cpu: formatCpu(totals.cpu / usage.data.cores) })}
          </p>
        </div>
        <div role="radiogroup" aria-label={t(PREFIX + "sortLabel")} className="flex h-8 items-center rounded-lg bg-muted/60 p-0.5 text-xs">
          {(["memory", "cpu"] as const).map(value => (
            <button key={value} type="button" role="radio" aria-checked={sort === value} onClick={() => setSort(value)}
              className={cn("h-7 rounded-md px-3 font-medium transition-colors", sort === value ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>
              {t(`${PREFIX}sort.${value}`)}
            </button>
          ))}
        </div>
      </div>

      <label className="relative mt-4 block">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t(PREFIX + "search")} aria-label={t(PREFIX + "search")}
          className="h-9 w-full rounded-xl border border-border/70 bg-background/60 pl-8 pr-3 text-[13px] outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-primary/50 focus:ring-2 focus:ring-primary/15" />
      </label>

      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_4.5rem_minmax(5.5rem,9rem)] items-center gap-x-3 px-2 pb-1.5 text-[11px] font-medium text-muted-foreground" aria-hidden>
        <span>{t(PREFIX + "columns.program")}</span>
        <span className="text-right">CPU</span>
        <span className="text-right">{t(PREFIX + "columns.memory")}</span>
      </div>
      <ul className="divide-y divide-border/50 rounded-xl border border-border/60" data-process-list>
        {shown.map(group => (
          <ProcessRow key={group.name} group={group} sort={sort} heaviest={heaviest} open={open === group.name}
            onToggle={() => setOpen(current => current === group.name ? null : group.name)} />
        ))}
        {shown.length === 0 && <li className="px-3 py-6 text-center text-xs text-muted-foreground">{t(PREFIX + "empty")}</li>}
      </ul>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>
          {t(PREFIX + "cpuNote")}
          {usage.data.unreadable > 0 && <> · {t(PREFIX + "unreadable", { count: usage.data.unreadable })}</>}
        </span>
        {!query && groups.length > SHOWN && (
          <button type="button" onClick={() => setAll(value => !value)} className="font-medium text-primary underline-offset-4 hover:underline">
            {all ? t(PREFIX + "showLess") : t(PREFIX + "showAll", { count: groups.length })}
          </button>
        )}
      </div>
    </BentoCard>
  );
}

function ProcessRow({ group, sort, heaviest, open, onToggle }: {
  group: ProcessGroup; sort: Sort; heaviest: number; open: boolean; onToggle: () => void;
}) {
  const { t } = useTranslation();
  const share = ((sort === "cpu" ? group.cpu : group.memory) / heaviest) * 100;
  const many = group.processes.length > 1;
  return (
    <li data-process-group={group.name}>
      <button type="button" onClick={many ? onToggle : undefined} aria-expanded={many ? open : undefined} disabled={!many}
        title={many ? undefined : `PID ${group.processes[0]?.pid}`}
        className="grid w-full grid-cols-[minmax(0,1fr)_4.5rem_minmax(5.5rem,9rem)] items-center gap-x-3 px-2 py-2 text-left transition-colors hover:bg-muted/40 disabled:cursor-default">
        <span className="flex min-w-0 items-center gap-1.5">
          <ChevronRight aria-hidden className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90", !many && "invisible")} />
          <span className="truncate text-[13px] font-medium">{group.name}</span>
          {many && <span className="shrink-0 rounded-full bg-muted px-1.5 text-[10.5px] text-muted-foreground">{t(PREFIX + "count", { count: group.processes.length })}</span>}
        </span>
        <span className={cn("text-right text-xs tabular-nums", group.cpu >= 50 ? "font-semibold text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>{formatCpu(group.cpu)}</span>
        <span className="flex flex-col items-end gap-1">
          <span className="text-xs font-medium tabular-nums">{formatMemory(group.memory)}</span>
          <span aria-hidden className="h-1 w-full overflow-hidden rounded-full bg-muted">
            <span className={cn("block h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none", sort === "cpu" ? "bg-amber-500/70" : "bg-primary/70")}
              style={{ width: `${Math.max(2, share)}%` }} />
          </span>
        </span>
      </button>
      {open && (
        <ul className="border-t border-border/40 bg-muted/25 py-1">
          {group.processes.map(process => (
            <li key={process.pid} className="grid grid-cols-[minmax(0,1fr)_4.5rem_minmax(5.5rem,9rem)] items-center gap-x-3 py-1 pl-8 pr-2 text-xs">
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="truncate">{process.name}</span>
                <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">{process.pid}</span>
              </span>
              <span className="text-right tabular-nums text-muted-foreground">{formatCpu(process.cpu)}</span>
              <span className="text-right tabular-nums">{formatMemory(process.memory)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
