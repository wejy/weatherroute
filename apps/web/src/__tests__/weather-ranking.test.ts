import type { DailyForecastDto, WeatherGoal } from "@/lib/types";
import { compareRanks, recommend, totalForPeriod, weatherRank } from "@/server/services/weather-ranking";
import { createTranslator, en, fi, formatRecommendation, formatSunshine } from "@solviax/i18n";

function day(overrides: Partial<DailyForecastDto> = {}): DailyForecastDto {
  return {
    date: "2026-07-04", dayLabel: "Sat", tempMaxC: 22, tempMinC: 14,
    precipitationProbability: 10, precipitationMm: 0, precipitationHours: 0,
    sunshineHours: 8, windSpeedMaxKmh: 12, cloudCover: 20,
    condition: "sunny", conditionLabel: "Sunny", ...overrides,
  };
}

function wins(goal: WeatherGoal, a: DailyForecastDto[], b: DailyForecastDto[]) {
  expect(compareRanks(weatherRank(goal, a), weatherRank(goal, b))).toBeLessThan(0);
}

test("warmest prioritizes the highest high even on cloudy or freezing days", () => {
  wins("warm", [day({ tempMaxC: 30, sunshineHours: 1 })], [day()]);
  wins("warm", [day({ tempMaxC: -2 })], [day({ tempMaxC: -10 })]);
  wins("warm", [day(), day()], [day(), day({ tempMaxC: 9 })]);
});

test("sun counts hours across the trip even with a passing shower", () => {
  wins("sun", [day({ precipitationProbability: 90 }), day()],
    [day({ sunshineHours: 10 }), day({ sunshineHours: 4 })]);
});

test("amount beats probability, then wet hours break ties", () => {
  const drizzle = day({ precipitationMm: 0.3, precipitationProbability: 90 });
  const downpour = day({ precipitationMm: 25, precipitationProbability: 60 });
  wins("dry", [drizzle], [downpour]);
  wins("rain", [downpour], [drizzle]);
  const longer = { ...drizzle, precipitationHours: 5 };
  wins("rain", [longer], [drizzle]);
  wins("dry", [drizzle], [longer]);
});

test("mild rewards staying close to 20 every day", () => {
  wins("mild", [day(), day()], [day({ tempMaxC: 20 }), day({ tempMaxC: 5 })]);
  wins("mild", [day()], [day({ windSpeedMaxKmh: 30 })]);
});

test("best favors a comfortable, steady weekend and penalizes extremes", () => {
  wins("best", [day(), day()], [day({ tempMaxC: 27 }), day({ tempMaxC: 8, precipitationMm: 15 })]);
  for (const worse of [day({ tempMaxC: 38 }), day({ windSpeedMaxKmh: 60 }),
    day({ condition: "storm" }), day({ condition: "freezing_rain" }), day({ condition: "hail" })]) {
    wins("best", [day()], [worse]);
  }
});

test("partial measurements cannot win by looking dry or sunny and ties remain equal", () => {
  const missing = day({ precipitationMm: undefined, sunshineHours: undefined });
  expect(totalForPeriod([day(), missing], "precipitationMm")).toBeUndefined();
  for (const goal of ["dry", "rain", "sun"] as const) {
    wins(goal, [day(), day()], [day(), missing]);
    expect(compareRanks(weatherRank(goal, [missing]), weatherRank(goal, [missing]))).toBe(0);
  }
});

test("sunshine duration rounds once and carries minutes in both languages", () => {
  expect(formatSunshine(createTranslator(fi), 8.75)).toBe("8 h 45 min aurinkoa");
  expect(formatSunshine(createTranslator(en), 8.999)).toBe("9 h 0 min of sunshine");
});

const fetched = { provider: "open-meteo", fetchedAt: "2026-07-03T11:00:00Z" } as const;

test("the suggested day follows the selected goal and skips ties and single days", () => {
  const saturday = day({ sunshineHours: 9, precipitationMm: 4, tempMaxC: 20 });
  const sunday = day({ date: "2026-07-05", sunshineHours: 3, tempMaxC: 27 });
  const pick = (goal: WeatherGoal) => recommend(goal, "Hanko", [saturday, sunday], fetched, []);
  for (const goal of ["sun", "rain", "mild"] as const) expect(pick(goal)?.bestDay).toBe(saturday.date);
  for (const goal of ["dry", "warm"] as const) expect(pick(goal)?.bestDay).toBe(sunday.date);
  expect(recommend("sun", "Hanko", [saturday], fetched, [])?.bestDay).toBeUndefined();
  expect(recommend("sun", "Hanko", [saturday, { ...saturday, date: sunday.date }], fetched, [])?.bestDay).toBeUndefined();
});

test("mild needs measured wind only to break a temperature tie", () => {
  const unknown = day({ windSpeedMaxKmh: undefined });
  const windy = day({ date: "2026-07-05", windSpeedMaxKmh: 25 });
  const pick = (...days: DailyForecastDto[]) => recommend("mild", "Hanko", days, fetched, [])!;
  expect(pick(unknown, windy).bestDay).toBeUndefined();
  expect(pick(day(), windy).bestDay).toBe(day().date);
  expect(pick(unknown, { ...windy, tempMaxC: 25 }).bestDay).toBe(unknown.date);
});

test("best skips a close call when missing wind could change the winner", () => {
  const unknown = day({ windSpeedMaxKmh: undefined });
  const windy = day({ date: "2026-07-05", windSpeedMaxKmh: 25 });
  const origin = day({ windSpeedMaxKmh: 20 });
  const pick = recommend("best", "Hanko", [unknown, windy], fetched, [origin, windy])!;
  expect(pick.bestDay).toBeUndefined();
  expect(pick.originMatch).toBeUndefined();
  expect(recommend("best", "Hanko", [origin], fetched, [unknown])!.originMatch).toBeUndefined();
  expect(recommend("best", "Hanko", [day()], fetched, [unknown])!.originMatch).toBeUndefined();

  const storm = day({ condition: "storm", date: windy.date });
  const clear = recommend("best", "Hanko", [unknown, storm], fetched, [day({ condition: "storm" }), storm])!;
  expect(clear.bestDay).toBe(unknown.date);
  expect(clear.originMatch).toBe("worse");
});

test("origin comparisons require matching dates and measurements, including real zeroes", () => {
  const compare = (origin: DailyForecastDto[]) => recommend("dry", "Hanko", [day()], fetched, origin);
  expect(compare([day()])?.originValue).toBe(0);
  expect(compare([day({ date: "2026-07-05" })])?.originValue).toBeUndefined();
  expect(compare([day({ precipitationMm: undefined })])?.originMatch).toBeUndefined();
  expect(recommend("sun", "Hanko", [day({ sunshineHours: undefined })], fetched, [])).toBeUndefined();
  expect(recommend("best", "Hanko", [day({ condition: "storm" })], fetched, [day()])?.originMatch).toBe("better");
});

test("the top pick uses the forecast fetch time and localized values", () => {
  const pick = recommend("sun", "Hanko", [day()], fetched, [day({ sunshineHours: 4.5 })])!;
  const finnish = formatRecommendation(createTranslator(fi), "fi", pick, "Espoo");
  expect(finnish.comparison).toBe("Espoo · 4 h 30 min aurinkoa");
  expect(finnish.detail).toContain("Open-Meteo");
  expect(formatRecommendation(createTranslator(en), "en", pick, "Espoo").comparison)
    .toBe("Espoo · 4 h 30 min of sunshine");
});
