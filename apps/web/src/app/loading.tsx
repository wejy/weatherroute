"use client";

import { useI18n } from "@/components/i18n/locale-provider";

export default function Loading() {
  const { t } = useI18n();
  return (
    <main id="main-content" className="mx-auto w-full max-w-5xl px-6 py-20" aria-busy="true">
      <p role="status" className="flex items-center gap-3 text-on-surface-variant">
        <span aria-hidden className="size-5 rounded-full border-2 border-primary border-t-transparent motion-safe:animate-spin" />
        {t("mobile.loading")}
      </p>
    </main>
  );
}
