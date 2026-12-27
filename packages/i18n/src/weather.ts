import type { Translator } from "./translate";

export function formatSunshine(t: Translator, hours: number): string {
  const minutes = Math.round(hours * 60);
  return t("card.sunshine", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}
