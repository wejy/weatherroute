import type { Recommendation } from "@solviax/i18n";
import type { DailyForecastDto, WeatherDto, WeatherGoal } from "@/lib/types";

export function totalForPeriod(
  days: DailyForecastDto[],
  field: "sunshineHours" | "precipitationMm" | "precipitationHours",
): number | undefined {
  let total = 0;
  for (const day of days) {
    const value = day[field];
    if (value == null || !Number.isFinite(value)) return undefined;
    total += value;
  }
  return total;
}

function dailyComfort(day: DailyForecastDto): number {
  // 30 points for sunshine, 25 each for dryness and comfort, 10 for wind.
  const sun = day.sunshineHours == null
    ? 1 - day.cloudCover / 100
    : Math.min(1, day.sunshineHours / 10);
  const dry = day.precipitationMm == null
    ? 1 - day.precipitationProbability / 100
    : 1 / (1 + day.precipitationMm / 2);
  const outsideComfort = Math.max(20 - day.tempMaxC, day.tempMaxC - 25, 0);
  const windPenalty = Math.max(0, (day.windSpeedMaxKmh ?? 15) - 15) / 3;
  const severe = ["storm", "hail", "freezing_rain"].includes(day.condition);
  return 30 * sun + 25 * dry + Math.max(0, 25 - 2 * outsideComfort)
    + Math.max(0, 10 - windPenalty) - (severe ? 40 : 0);
}

// Higher values win. Only use later entries to break ties.
// Missing totals rank after complete measurements, including a real zero.
export function weatherRank(goal: WeatherGoal, days: DailyForecastDto[]): number[] {
  const mean = (value: (day: DailyForecastDto) => number) =>
    days.reduce((sum, day) => sum + value(day), 0) / days.length;
  const probability = mean((day) => day.precipitationProbability);
  switch (goal) {
    case "warm":
      return [Math.max(...days.map((day) => day.tempMaxC)), mean((day) => day.tempMaxC)];
    case "sun":
      return [totalForPeriod(days, "sunshineHours") ?? -1, -probability, -mean((day) => day.cloudCover)];
    case "dry":
    case "rain": {
      const direction = goal === "dry" ? -1 : 1;
      const mm = totalForPeriod(days, "precipitationMm");
      const hours = totalForPeriod(days, "precipitationHours");
      return [
        mm == null ? -Infinity : direction * Math.round(mm * 10),
        hours == null ? -Infinity : direction * hours,
        direction * probability,
      ];
    }
    case "mild":
      return [
        -mean((day) => Math.abs(day.tempMaxC - 20)),
        -mean((day) => day.windSpeedMaxKmh ?? 15),
        -probability,
      ];
    case "best": {
      const scores = days.map(dailyComfort);
      const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
      // Up to 10 points for consistency, weighted toward the worst day.
      return [average + Math.max(0, 10 - (average - Math.min(...scores)) / 3)];
    }
    // Older API clients can still request these two goals.
    case "calm":
      return [-probability + mean((day) => day.condition === "cloudy" ? 10 : 0)];
    case "cloudy":
      return [mean((day) => ["cloudy", "partly_cloudy"].includes(day.condition) ? 1 : 0)];
  }
}

export function compareRanks(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i]! > b[i]! ? -1 : 1;
  }
  return 0;
}

// Missing wind gets full points by default. Check the other extreme before
// declaring a winner. At 45 km/h the wind contribution reaches zero.
function lowestRank(goal: WeatherGoal, days: DailyForecastDto[], rank: number[]) {
  if (goal !== "best" || days.every(day => day.windSpeedMaxKmh != null)) return rank;
  return weatherRank(goal, days.map(day =>
    day.windSpeedMaxKmh == null ? { ...day, windSpeedMaxKmh: 45 } : day
  ));
}

/** Explain the winner using the same measurements and tie breakers as Discover. */
export function recommend(
  goal: WeatherGoal,
  name: string,
  days: DailyForecastDto[],
  weather: Pick<WeatherDto, "provider" | "fetchedAt">,
  originDays: DailyForecastDto[],
): Recommendation | undefined {
  if (!days.length || goal === "calm" || goal === "cloudy") return;
  const measured = (period: DailyForecastDto[]) => {
    if (goal === "sun") return totalForPeriod(period, "sunshineHours") != null;
    if (goal === "dry" || goal === "rain") return totalForPeriod(period, "precipitationMm") != null;
    return true;
  };
  if (!measured(days)) return;

  const rank = weatherRank(goal, days);
  const sameDates = days.length === originDays.length &&
    days.every((day, i) => day.date === originDays[i]?.date);
  let originMatch: Recommendation["originMatch"];
  let originValue: number | undefined;
  if (sameDates && measured(originDays)) {
    const originRank = weatherRank(goal, originDays);
    const originBest = compareRanks(originRank, lowestRank(goal, days, rank));
    const originWorst = compareRanks(lowestRank(goal, originDays, originRank), rank);
    if (goal === "dry" || goal === "rain") originValue = totalForPeriod(originDays, "precipitationMm");
    if (goal === "sun" || goal === "warm") originValue = originRank[0];
    if (goal === "mild") originValue = -originRank[0]!;
    if (originBest === originWorst) {
      originMatch = originBest < 0 ? "better" : originBest > 0 ? "worse" : "equal";
    }
  }

  const sorted = days.map(day => ({ day, rank: weatherRank(goal, [day]) }))
    .sort((a, b) => compareRanks(a.rank, b.rank));
  const [first, second] = sorted;
  const missingWindTie = goal === "mild" && first && second && first.rank[0] === second.rank[0] &&
    sorted.some(({ day, rank }) => rank[0] === first.rank[0] && day.windSpeedMaxKmh == null);
  const bestDay = first && second && !missingWindTie &&
    compareRanks(lowestRank(goal, [first.day], first.rank), second.rank) < 0
    ? first.day.date : undefined;

  return {
    name, goal, bestDay, originMatch, originValue,
    provider: weather.provider,
    fetchedAt: weather.fetchedAt,
    high: Math.max(...days.map(day => day.tempMaxC)),
    sunshineHours: totalForPeriod(days, "sunshineHours"),
    precipitationMm: totalForPeriod(days, "precipitationMm"),
    mildDeviation: goal === "mild" ? -rank[0]! : undefined,
  };
}
