"use client";

import type { WeatherGoal } from "@/lib/types";
import { useI18n } from "@/components/i18n/locale-provider";
import { cn } from "@/lib/utils";

export function RankingHint({ goal, className }: { goal: WeatherGoal; className?: string }) {
  const { t } = useI18n();
  const hint = t(`ranking.${goal}`);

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
