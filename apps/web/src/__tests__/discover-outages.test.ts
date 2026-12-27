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
  placesWithinRadius: async () => [{
    id: "espoo", name: "Espoo", placeName: "Espoo", lat: 60.2, lon: 24.65, distanceKm: 16,
  }],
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
  jest.mocked(fetchWeatherBatch).mockResolvedValueOnce([null, weather]);
  const result = await discoverDestinations({ ...query, datePreset: "custom",
    startDate: today.date, endDate: today.date, weatherGoal: "sun" });
  expect(result.destinations[0]?.forecast.sunshineHours).toBe(tomorrow.sunshineHours);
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
