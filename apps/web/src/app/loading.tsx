"use client";

import { useI18n } from "@/components/i18n/locale-provider";

export default function Loading() {
  const { t } = useI18n();
  return (
    <main id="main-content" className="mx-auto w-full max-w-5xl px-6 py-20" aria-busy="true">
      <p role="status" className="mb-6 flex items-center gap-3 text-on-surface-variant">
        <span aria-hidden className="size-5 rounded-full border-2 border-primary border-t-transparent motion-safe:animate-spin" />
        {t("mobile.loading")}
      </p>
      <div aria-hidden className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 motion-safe:animate-pulse">
        {[1, 2, 3].map((id) => (
          <div key={id} className="overflow-hidden rounded-2xl bg-surface-container-low">
            <div className="h-36 bg-surface-container-high" />
            <div className="m-5 h-5 w-1/2 rounded bg-surface-container-high" />
            <div className="m-5 h-3 w-3/4 rounded bg-surface-container-high" />
          </div>
        ))}
      </div>
    </main>
  );
}
