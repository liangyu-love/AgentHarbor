import type { ElementType, ReactNode } from "react";
import { cn } from "@/lib/utils";

// The opening of a page, in the poster language shared by every page: an
// English kicker, a display title and the page's primary actions. Optional
// children render as a strip under a hairline.
export function PageHero({ kicker, icon, title, titleAs: Title = "h1", titleId, titleClassName, badge,
  description, actions, children, className, childrenClassName }: {
  kicker: string;
  icon?: ReactNode;
  title: ReactNode;
  titleAs?: ElementType;
  titleId?: string;
  titleClassName?: string;
  badge?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  childrenClassName?: string;
}) {
  return (
    <section className={cn(
      "route-surface route-rise relative overflow-hidden rounded-[26px] border border-border/80 bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04),0_20px_44px_-28px_rgba(15,23,42,0.18)] dark:border-white/[0.08] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_24px_50px_-28px_rgba(0,0,0,0.8)]",
      className,
    )}>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-primary/45 to-transparent"
      />
      <div className="relative flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex min-w-0 items-center gap-3.5">
          {icon && (
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary via-primary to-primary/75 text-primary-foreground shadow-[0_12px_26px_-8px_hsl(var(--primary)/0.65),inset_0_1px_0_rgba(255,255,255,0.35)] ring-1 ring-primary/30 [&_svg]:h-5 [&_svg]:w-5">
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <p className="poster-kicker text-[10px] text-primary">{kicker}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Title id={titleId} className={cn("poster-title text-[26px]", titleClassName)}>{title}</Title>
              {badge}
            </div>
            {description && <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 sm:shrink-0">{actions}</div>}
      </div>
      {children && (
        <div className={cn("relative border-t border-border/60 bg-background/35 px-5 py-4 dark:bg-black/15 sm:px-6", childrenClassName)}>
          {children}
        </div>
      )}
    </section>
  );
}
