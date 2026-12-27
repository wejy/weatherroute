import { chargeableDiscover, withForecastQuota } from "@/server/dal/forecast-quota";
import { placesWithinRadius } from "@/server/dal/places";
import { discoverQuerySchema } from "@/lib/validation/schemas";
import { WeatherUnavailableError } from "@/lib/weather-errors";
import { fetchWeatherBatch } from "@/server/integrations/weather";
import { mockWeatherProvider } from "@/server/integrations/weather/mock";
import { discoverDestinations } from "@/server/services/weather-service";

jest.mock("@/server/dal/discover-limits", () => ({
  resolveDiscoverLimits: async () => ({ tier: "anon", display: 5, weather: 10 }),
  weatherLimitForRadius: () => 10,
}));
jest.mock("@/server/dal/user-prefs", () => ({
  getEffectiveSameCountryOnly: async () => ({ effective: false }),
}));
jest.mock("@/server/dal/places", () => ({
  placesWithinRadius: jest.fn(async () => [{
    id: "espoo", name: "Espoo", placeName: "Espoo", lat: 60.2, lon: 24.65, distanceKm: 16,
  }]),
}));
jest.mock("@/server/services/place-images", () => ({
  enrichDestinationImages: async (places: unknown[]) => places,
}));
jest.mock("@/server/integrations/weather", () => ({ fetchWeatherBatch: jest.fn() }));

const query = discoverQuerySchema.parse({ origin: "Helsinki", lat: 60.17, lon: 24.94 });

test("a cached origin alone cannot hide a destination outage", async () => {
  const origin = await mockWeatherProvider.getForecast({ lat: 60.17, lon: 24.94 });
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([origin, null]);
  await expect(discoverDestinations(query)).rejects.toBeInstanceOf(WeatherUnavailableError);
});

test("available destinations survive without attributing their weather to the origin", async () => {
  const destination = await mockWeatherProvider.getForecast({ lat: 60.2, lon: 24.65 });
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([null, destination]);
  const result = await discoverDestinations(query);
  expect(result.mapMarkers.map((marker) => marker.id)).toEqual(["espoo"]);
  expect(result.originCurrent).toBeUndefined();
});

test("ranking and display use the same local day across a timezone boundary", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  const today = weather.daily.shift()!;
  const tomorrow = weather.daily[0]!;
  weather.timezone = "Pacific/Kiritimati";
  weather.fetchedAt = new Date(today.date + "T23:30:00").toISOString();
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([null, weather]);
  const result = await discoverDestinations({ ...query, datePreset: "custom",
    startDate: today.date, endDate: today.date, weatherGoal: "sun" });
  expect(result.destinations[0]?.forecast.sunshineHours).toBe(tomorrow.sunshineHours);
});

test("a shifted local forecast keeps the summary without suggesting a day outside the trip", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  const startDate = weather.daily.shift()!.date;
  const endDate = weather.daily[0]!.date;
  weather.timezone = "Pacific/Kiritimati";
  weather.fetchedAt = new Date(startDate + "T23:30:00").toISOString();
  weather.daily[0]!.sunshineHours = 1;
  weather.daily[1]!.sunshineHours = 9;
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([null, weather]);
  const result = await discoverDestinations({ ...query, datePreset: "custom",
    startDate, endDate, weatherGoal: "sun" });
  expect(result.recommendation?.sunshineHours).toBe(10);
  expect(result.recommendation?.bestDay).toBeUndefined();
});

test("incomplete dates do not masquerade as either a dry weekend or a provider outage", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  const startDate = weather.daily[0]!.date;
  const endDate = weather.daily[2]!.date;
  weather.daily.splice(1, 1);
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([null, weather]);
  const result = await discoverDestinations({ ...query, datePreset: "custom", startDate, endDate });
  expect(result.destinations).toEqual([]);
});

test("a missing high or low today never promotes tomorrow's weather", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  weather.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const date = weather.daily.shift()!.date;
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([null, weather]);
  const result = await discoverDestinations({ ...query, datePreset: "custom",
    startDate: date, endDate: date, weatherGoal: "sun" });
  expect(result.destinations).toEqual([]);
});

test("the last day shifts back only when the destination is a day behind", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  const date = weather.daily.pop()!.date;
  weather.fetchedAt = new Date(weather.daily[0]!.date + "T00:05:00").toISOString();
  const search = { ...query, datePreset: "custom" as const, startDate: date, endDate: date };
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([null, weather]);
  expect((await discoverDestinations(search)).destinations).toHaveLength(0);

  weather.timezone = "Pacific/Pago_Pago";
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([null, weather]);
  expect((await discoverDestinations(search)).destinations).toHaveLength(1);
});

test("missing trip coverage preserves current conditions without inventing a forecast or spending credit", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  const startDate = weather.daily[2]!.date;
  const endDate = weather.daily.splice(3, 1)[0]!.date;
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([weather, weather]);
  const check = jest.fn(async () => ({ paywalled: false, quota: null }));
  const { result } = await withForecastQuota(
    check, { consume: true },
    () => discoverDestinations({ ...query, datePreset: "custom", startDate, endDate }),
    chargeableDiscover,
  );
  expect(result?.forecastUnavailable).toBe(true);
  expect(result?.originCurrent).toBeDefined();
  expect(result?.originForecast).toBeUndefined();
  expect(check).toHaveBeenCalledTimes(1);
  expect(check).toHaveBeenCalledWith({ consume: false });
});

test("a genuinely empty search radius retains normal quota handling", async () => {
  jest.mocked(placesWithinRadius).mockResolvedValueOnce([]);
  const origin = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([origin]);
  const result = await discoverDestinations(query);
  expect(result.forecastUnavailable).toBe(false);
  expect(chargeableDiscover(result)).toBe(true);
});

test("yesterday's cache still uses today's exact forecast after midnight", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  const today = weather.daily[1]!;
  weather.timezone = "Pacific/Kiritimati";
  weather.fetchedAt = new Date(weather.daily[0]!.date + "T23:30:00").toISOString();
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([null, weather]);
  const result = await discoverDestinations({ ...query, datePreset: "custom",
    startDate: today.date, endDate: today.date });
  expect(result.destinations[0]?.forecast.tempMaxC).toBe(today.tempMaxC);
});
