import type { Translator } from "./translate";

export function formatSunshine(t: Translator, hours: number): string {
  const minutes = Math.round(hours * 60);
  return t("card.sunshine", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

export interface Recommendation {
  name: string;
  goal: "best" | "sun" | "dry" | "rain" | "warm" | "mild";
  originValue?: number;
  bestDay?: string;
  fetchedAt: string;
  provider: string;
  originMatch?: "better" | "equal" | "worse";
  high: number;
  sunshineHours?: number;
  precipitationMm?: number;
  mildDeviation?: number;
}

export function formatRecommendation(
  t: Translator,
  locale: "fi" | "en",
  pick: Recommendation,
  origin: string,
) {
  const number = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 1 });
  const high = (value: number) => t("pick.high", { value: number(value) });
  const rain = (value: number) => t("pick.rain", { value: number(value) });
  const mild = (value: number) => t("pick.mild", { value: number(value) });
  const sun = (value: number) => formatSunshine(t, value);
  const primary = { warm: high, sun, dry: rain, rain, mild, best: high }[pick.goal];
  const facts = [high(pick.high)];
  if (pick.sunshineHours != null) facts.push(sun(pick.sunshineHours));
  if (pick.precipitationMm != null) facts.push(rain(pick.precipitationMm));
  if (pick.mildDeviation != null) facts.unshift(mild(pick.mildDeviation));

  const bestDay = pick.bestDay && new Date(pick.bestDay + "T12:00:00Z").toLocaleDateString(locale, {
    weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
  });
  const source = pick.provider === "mock" ? t("pick.demo") : pick.provider === "open-meteo" ? "Open-Meteo" : pick.provider;
  const fetched = new Date(pick.fetchedAt).toLocaleString(locale, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
  });
  return {
    title: t("pick.title", { name: pick.name }),
    facts: facts.join(" · "),
    comparison: pick.originValue != null
      ? [origin, primary(pick.originValue)].join(" · ")
      : pick.originMatch && t(`pick.${pick.originMatch}`, { origin, name: pick.name }),
    detail: [bestDay && t("pick.day", { day: bestDay }), source, t("pick.fetched", { time: fetched })]
      .filter(Boolean).join(" · "),
  };
}
