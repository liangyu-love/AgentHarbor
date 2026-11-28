import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Calendar,
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { AccountResetCreditsBadge } from "@/components/accounts/account-reset-credits";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import type { AccountRateLimitWindow, CodexAccountSummary } from "@/types";

export function planLabel(plan: string, unknown: string) {
  const labels: Record<string, string> = {
    free: "Free",
    plus: "Plus",
    pro5x: "Pro 5x",
    pro20x: "Pro 20x",
    team: "Team",
    business: "Business",
    enterprise: "Enterprise",
    edu: "Edu",
  };
  return labels[plan.toLowerCase()] ?? (plan && plan !== "unknown" ? plan : unknown);
}

/** An email shown by its first and last letters only, until revealed. */
export function maskEmail(email: string) {
  const [localPart, domain] = email.split("@");
  return domain
    ? `${localPart.slice(0, 1)}${"•".repeat(Math.max(3, localPart.length - 2))}${localPart.length > 1 ? localPart.slice(-1) : ""}@${domain}`
    : email ? "••••" : "";
}

function statusStyle(status: CodexAccountSummary["usageStatus"]) {
  if (status === "healthy") return "bg-emerald-500";
  if (status === "expired") return "bg-amber-500";
  if (status === "error") return "bg-destructive";
  return "bg-muted-foreground/40";
}

function QuotaRing({
  label,
  window,
  resetTemplate,
}: {
  label: string;
  window: AccountRateLimitWindow | null;
  resetTemplate: (time: string) => string;
}) {
  const gradientId = useId();
  const value = window?.remainingPercent ?? null;
  const radius = 29;
  const circumference = Math.PI * 2 * radius;
  const progress = value == null ? 0 : Math.min(100, Math.max(0, value)) / 100;
  const offset = circumference * (1 - progress);
  const tone = value == null
    ? "text-muted-foreground"
    : value <= 15
      ? "text-rose-500"
      : value <= 35
        ? "text-amber-500"
        : "text-emerald-500";
  // Light → deep stops of the same hue give the arc depth instead of a flat stroke.
  const stops = value == null
    ? null
    : value <= 15
      ? ["#fda4af", "#e11d48"]
      : value <= 35
        ? ["#fcd34d", "#d97706"]
        : ["#6ee7b7", "#059669"];
  // End of the arc in the rotated (-90°) SVG frame.
  const angle = progress * Math.PI * 2;
  const tip = { x: 36 + radius * Math.cos(angle), y: 36 + radius * Math.sin(angle) };

  // Parse reset time
  let resetTimeFormatted = "—";
  if (window?.resetsAt) {
    const d = new Date(window.resetsAt * 1000);
    const dateStr = `${d.getMonth() + 1}/${d.getDate()}`;
    const timeStr = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
    resetTimeFormatted = resetTemplate(`${dateStr} ${timeStr}`);
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col items-center justify-center p-1">
      <div className="relative h-[70px] w-[70px]">
        <svg viewBox="0 0 72 72" className="h-full w-full -rotate-90 overflow-visible" aria-hidden>
          {stops && (
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={stops[0]} />
                <stop offset="100%" stopColor={stops[1]} />
              </linearGradient>
            </defs>
          )}
          {/* Recessed track: a soft inner fill plus a thin groove. */}
          <circle cx="36" cy="36" r={radius - 5} className="fill-muted/40 dark:fill-muted/20" />
          <circle cx="36" cy="36" r={radius} fill="none" strokeWidth="6" className="stroke-muted/60 dark:stroke-muted/40" />
          {stops && progress > 0 && (
            <>
              {/* Glow under the arc, same shape, blurred by opacity and width. */}
              <circle
                cx="36"
                cy="36"
                r={radius}
                fill="none"
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={offset}
                stroke={`url(#${gradientId})`}
                className="opacity-20 transition-all duration-700 ease-out"
              />
              <circle
                cx="36"
                cy="36"
                r={radius}
                fill="none"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={offset}
                stroke={`url(#${gradientId})`}
                className="transition-all duration-700 ease-out"
              />
              {/* Specular highlight along the inner edge of the arc. */}
              <circle
                cx="36"
                cy="36"
                r={radius - 1.5}
                fill="none"
                strokeWidth="1.2"
                strokeLinecap="round"
                strokeDasharray={Math.PI * 2 * (radius - 1.5)}
                strokeDashoffset={Math.PI * 2 * (radius - 1.5) * (1 - progress)}
                className="stroke-white/45 transition-all duration-700 ease-out dark:stroke-white/25"
              />
              <circle cx={tip.x} cy={tip.y} r="2" className="fill-white dark:fill-white/90" />
            </>
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={cn("font-mono text-sm font-bold leading-none tracking-tight tabular-nums", tone)}>
            {value == null ? "—" : `${value}%`}
          </span>
        </div>
      </div>
      <div className="mt-1.5 text-center">
        <p className="font-mono text-[11px] font-semibold tracking-tight text-foreground/90">
          <span className="font-bold">{label}</span>
          <span className="mx-1 text-muted-foreground/50">·</span>
          <span className="text-muted-foreground">{resetTimeFormatted}</span>
        </p>
      </div>
    </div>
  );
}

export function AccountCard({
  account,
  switching,
  refreshing,
  onSwitch,
  onDelete,
  onRefresh,
}: {
  account: CodexAccountSummary;
  switching: boolean;
  refreshing: boolean;
  onSwitch: () => void;
  onDelete: () => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [emailVisible, setEmailVisible] = useState(false);
  const statusText = t(`accounts.${account.usageStatus}`);
  const email = account.email;
  const maskedEmail = maskEmail(email);
  const title = email ? (emailVisible ? email : maskedEmail) : account.displayName;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(account.email || account.displayName);
      setCopied(true);
      toast({ title: t("accountCard.copied") });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: t("accountCard.copyFailed"), variant: "destructive" });
    }
  };

  const isPlus = /plus/i.test(account.plan);
  const isTeamOrPro = /pro|team|business|enterprise/i.test(account.plan);

  return (
    <article
      className={cn(
        "group relative flex flex-col justify-between overflow-hidden rounded-[22px] border bg-card/95 backdrop-blur-md transition-all duration-300",
        account.isActive
          ? "border-emerald-500/45 ring-1 ring-emerald-500/20 shadow-[0_14px_36px_-14px_rgba(16,185,129,0.28)] dark:shadow-[inset_0_1px_0_rgba(16,185,129,0.25),0_18px_40px_-16px_rgba(16,185,129,0.3)]"
          : "border-border/80 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_24px_-18px_rgba(15,23,42,0.16)] hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-[0_16px_32px_-16px_hsl(var(--primary)/0.35)] dark:border-white/[0.08] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_14px_30px_-20px_rgba(0,0,0,0.75)]",
      )}
    >
      {/* Top luminous accent bar */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-[3px] transition-opacity duration-300",
          account.isActive
            ? "bg-gradient-to-r from-emerald-400 via-teal-400 to-emerald-500 opacity-100"
            : "bg-gradient-to-r from-primary/70 via-violet-500/60 to-cyan-400/70 opacity-0 group-hover:opacity-100",
        )}
      />
      {/* Top Header: Email Title + Status Badge */}
      <div className="px-4 pb-2.5 pt-3.5">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className={cn(
                "h-2.5 w-2.5 shrink-0 rounded-full",
                statusStyle(account.usageStatus),
                account.isActive && "shadow-[0_0_8px_hsl(142,76%,36%)]"
              )}
            />
            <h3
              className="truncate text-sm font-bold tracking-tight text-foreground/95"
              title={title}
            >
              {title}
            </h3>
          </div>
          {email && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-7 w-7 shrink-0 text-muted-foreground"
              onClick={() => setEmailVisible(visible => !visible)}
              aria-label={t(emailVisible ? "accounts.hideEmail" : "accounts.showEmail")}
              aria-pressed={emailVisible}
              title={t(emailVisible ? "accounts.hideEmail" : "accounts.showEmail")}
            >
              {emailVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </Button>
          )}
        </div>

        {/* Badges line: Plan Badge + Active Badge */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge
            variant="outline"
            className={cn(
              "gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-wide",
              isPlus && "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
              isTeamOrPro && "border-primary/30 bg-primary/10 text-primary",
              !isPlus && !isTeamOrPro && "border-border bg-muted/60 text-muted-foreground",
            )}
          >
            <Sparkles className="h-3 w-3" />
            {planLabel(account.plan, t("accounts.planUnknown"))}
          </Badge>

          {account.isActive && (
            <Badge className="gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 shadow-none dark:text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {t("accounts.current")}
            </Badge>
          )}
          <AccountResetCreditsBadge account={account} refreshing={refreshing} onRefresh={onRefresh} />
        </div>
      </div>

      {/* Middle: 2x2 Info Grid with clean icons */}
      <div className="grid grid-cols-2 gap-2.5 border-y border-border/50 bg-black/[0.015] px-4 py-2.5 text-xs dark:bg-white/[0.015]">
        {/* User Nickname */}
        <div className="flex min-w-0 items-start gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted/60 text-muted-foreground">
            <User className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-muted-foreground">{t("accountCard.nickname")}</p>
            <p className="truncate font-semibold text-foreground/90" title={account.displayName}>
              {account.displayName || "—"}
            </p>
          </div>
        </div>

        {/* Auth Mode */}
        <div className="flex min-w-0 items-start gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted/60 text-muted-foreground">
            <Shield className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-muted-foreground">{t("accountCard.authMode")}</p>
            <p className="truncate font-semibold text-foreground/90">
              {t("accounts.chatgptOauth")}
            </p>
          </div>
        </div>

        {/* Subscription Status */}
        <div className="flex min-w-0 items-start gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted/60 text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-muted-foreground">{t("accountCard.subscription")}</p>
            <p className="truncate font-semibold text-foreground/90">
              {account.usageStatus === "healthy" ? t("accountCard.validSubscription") : statusText}
            </p>
          </div>
        </div>

        {/* Expiry or Last checked */}
        <div className="flex min-w-0 items-start gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted/60 text-muted-foreground">
            <Calendar className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-muted-foreground">{t("accountCard.lastSync")}</p>
            <p className="truncate font-semibold text-foreground/90" title={account.lastUsageAt ? new Date(account.lastUsageAt * 1000).toLocaleString() : undefined}>
              {account.lastUsageAt
                ? new Date(account.lastUsageAt * 1000).toLocaleString()
                : t("accounts.unknown")}
            </p>
          </div>
        </div>
      </div>

      {/* Quota Ring Dual Displays */}
      <div className="flex items-center justify-around divide-x divide-border/50 px-2 py-2.5">
        <QuotaRing
          label={t("accountCard.window5h")}
          window={account.primaryWindow}
          resetTemplate={(time) => t("accountCard.resetAt", { time })}
        />
        <QuotaRing
          label={t("accountCard.windowWeekly")}
          window={account.secondaryWindow}
          resetTemplate={(time) => t("accountCard.resetAt", { time })}
        />
      </div>

      {account.usageError && (
        <p className="mx-4 mb-3 rounded-xl bg-destructive/10 px-3 py-2 text-[11px] leading-relaxed text-destructive border border-destructive/20 select-text">
          {account.usageError}
        </p>
      )}

      {/* Footer Actions */}
      <div className="flex items-center justify-between border-t border-border/50 bg-black/[0.015] px-4 py-2.5 dark:bg-white/[0.015]">
        {/* Left: Active indicator or Set Active Button */}
        <div>
          {account.isActive ? (
            <div className="flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400 text-xs">
              <Check className="h-4 w-4" />
              <span>{t("accountCard.currentAccount")}</span>
            </div>
          ) : (
            <Button
              variant="outline"
              size="xs"
              className="h-7 gap-1.5 rounded-lg border-border/80 px-2.5 text-[11px] font-semibold shadow-2xs transition-all hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
              onClick={onSwitch}
              disabled={switching}
            >
              {switching ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <LogIn className="h-3.5 w-3.5" />}
              <span>{switching ? t("accounts.switching") : t("accounts.setCurrent")}</span>
            </Button>
          )}
        </div>

        {/* Right: Refresh Quota Button, Copy Button, Delete Button in soft pill capsule */}
        <div className="flex items-center gap-1 rounded-2xl bg-muted/50 p-1 border border-border/50">
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-7 w-7 rounded-xl text-muted-foreground hover:bg-background hover:text-foreground hover:shadow-xs transition-all"
            onClick={onRefresh}
            disabled={refreshing}
            title={t("accountCard.refreshQuota")}
            aria-label={t("accountCard.refreshQuota")}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin text-primary motion-reduce:animate-none")} />
          </Button>

          <Button
            variant="ghost"
            size="icon-sm"
            className="h-7 w-7 rounded-xl text-muted-foreground hover:bg-background hover:text-foreground hover:shadow-xs transition-all"
            onClick={handleCopy}
            title={t("accountCard.copyAccount")}
            aria-label={t("accountCard.copyAccount")}
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
          </Button>

          <Button
            variant="ghost"
            size="icon-sm"
            className="h-7 w-7 rounded-xl text-muted-foreground hover:bg-destructive/15 hover:text-destructive hover:shadow-xs transition-all"
            onClick={onDelete}
            disabled={account.isActive}
            title={account.isActive ? t("accounts.activeDeleteBlocked") : t("accounts.remove")}
            aria-label={account.isActive ? t("accounts.activeDeleteBlocked") : t("accounts.remove")}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </article>
  );
}
