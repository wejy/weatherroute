"use client";

import { formatRecommendation, type Recommendation } from "@solviax/i18n";
import type { WeatherGoal } from "@/lib/types";
import { useI18n } from "@/components/i18n/locale-provider";
import { cn } from "@/lib/utils";

export function RankingHint({ goal, className, recommendation, origin }: {
  goal: WeatherGoal;
  className?: string;
  recommendation?: Recommendation;
  origin: string;
}) {
  const { t, locale } = useI18n();
  const pick = recommendation && formatRecommendation(t, locale, recommendation, origin);
  const hint = t(`ranking.${goal}`);

  if (pick) {
    return (
      <div className={cn("rounded-xl bg-secondary/10 px-4 py-3 text-sm", className)} role="note">
        <p className="font-semibold text-secondary">{pick.title}</p>
        <p className="mt-1 text-on-surface">{pick.facts}</p>
        {pick.comparison && <p className="text-on-surface">{pick.comparison}</p>}
        <p className="mt-1 text-xs text-on-surface-variant">{pick.detail}</p>
        <p className="mt-2 text-on-surface-variant">{hint}</p>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-xl border border-outline-variant/20 bg-surface-container-low/80 px-3 py-2.5 text-left",
        className,
      )}
      role="note"
    >
      <span
        className="material-symbols-outlined mt-0.5 shrink-0 text-[20px] leading-none text-secondary"
        aria-hidden="true"
      >
        help
      </span>
      <p className="m-0 text-sm leading-snug text-on-surface-variant">{hint}</p>
    </div>
  );
}
