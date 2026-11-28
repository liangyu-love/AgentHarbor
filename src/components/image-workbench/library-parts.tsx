import i18n from "@/lib/i18n";
import { useTranslation } from "react-i18next";
import { useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PROMPT_LIMITS, type LibraryBook } from "./use-prompt-library";

const BOOK_TABS: { kind: LibraryBook; label: string; title: string }[] = [
  { kind: "prompts", get label() { return i18n.t("image.studio.library.tabs.prompts.label"); }, get title() { return i18n.t("image.studio.library.tabs.prompts.title"); } },
  { kind: "materials", get label() { return i18n.t("image.studio.library.tabs.materials.label"); }, get title() { return i18n.t("image.studio.library.tabs.materials.title"); } },
  { kind: "images", get label() { return i18n.t("image.studio.library.tabs.images.label"); }, get title() { return i18n.t("image.studio.library.tabs.images.title"); } },
];

/** The 画谱's title row: the book tabs, a count, the book's own actions and the fold. */
export function BookHeader({ kind, onKindChange, count, countLabel, collapsed, onCollapsedChange, actions }: {
  kind: LibraryBook;
  onKindChange: (kind: LibraryBook) => void;
  count: number;
  countLabel: string;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  /** Shown while the book is open. */
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
      <span className="inline-flex min-w-0 items-center gap-1.5 font-serif font-semibold text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#b83b38] dark:text-[#d94f4b]" />
        <span className="shrink-0">{t("image.studio.library.name")}</span>
        <span role="tablist" aria-label={t("image.studio.library.books")} className="inline-flex shrink-0 items-center gap-0.5">
          {BOOK_TABS.map(tab => (
            <button key={tab.kind} type="button" role="tab" aria-selected={tab.kind === kind} title={tab.title}
              onClick={() => { onKindChange(tab.kind); onCollapsedChange(false); }}
              className={cn(
                "rounded px-1 py-px font-serif text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#b83b38]/35",
                tab.kind === kind
                  ? "font-semibold text-[#b83b38] underline decoration-[#b83b38]/40 underline-offset-4 dark:text-[#fca5a5]"
                  : "font-normal text-muted-foreground hover:text-foreground",
              )}>
              {tab.label}
            </button>
          ))}
        </span>
        {count > 0 && (
          <span className="shrink-0 rounded-full bg-[#b83b38]/10 px-1.5 py-px text-[10px] font-normal text-[#b83b38] dark:bg-[#d94f4b]/15 dark:text-[#fca5a5]">
            {count} {countLabel}
          </span>
        )}
      </span>
      <div className="flex items-center gap-0.5">
        {!collapsed && actions}
        <Button type="button" variant="ghost" size="xs" className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          onClick={() => onCollapsedChange(!collapsed)}>
          <span>{collapsed ? t("image.studio.library.expand") : t("image.studio.library.collapse")}</span>
          {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </Button>
      </div>
    </div>
  );
}

/** A group name being typed: Enter or leaving the field keeps it, Esc drops it. */
export function GroupNameInput({ label, initial, taken, onSubmit, onCancel }: {
  label: string;
  initial: string;
  taken: (name: string) => boolean;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const name = value.trim();
  const error = !name ? t("image.studio.library.nameRequired", { label }) : taken(name) ? t("image.studio.library.nameTaken", { label }) : null;
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    if (keep && !error && name !== initial) onSubmit(name);
    else onCancel();
  };
  return (
    <input
      autoFocus
      value={value}
      maxLength={PROMPT_LIMITS.groupName}
      onChange={event => setValue(event.target.value)}
      onKeyDown={event => {
        if (event.key === "Enter") {
          event.preventDefault();
          // A taken name stays open to be fixed; an empty one just closes.
          if (!error || !name) finish(true);
        }
        if (event.key === "Escape") {
          event.preventDefault();
          finish(false);
        }
      }}
      onBlur={() => finish(true)}
      placeholder={t("image.studio.library.namePlaceholder", { label })}
      aria-label={t("image.studio.library.namePlaceholder", { label })}
      aria-invalid={Boolean(error && name)}
      title={error && name ? error : t("image.studio.library.nameKeys")}
      className={cn(
        "h-7 w-32 rounded-md border bg-background px-2 font-serif text-[11px] outline-none focus:border-[#b83b38]/50",
        error && name ? "border-destructive/60" : "border-border/70",
      )}
    />
  );
}
