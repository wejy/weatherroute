import { mockWeatherProvider } from "@/server/integrations/weather/mock";
import { withApiLog } from "@/lib/api-log";
import { readPlaceExtras } from "@/server/dal/place-extras";
import { readWeatherCacheBatch, writeWeatherCache } from "@/server/dal/weather-cache";
import { placeholderImageFor } from "@/server/integrations/places/candidates";
import { resolveDestinationImageUrl } from "@/server/services/place-images";
import { fetchWeather, fetchWeatherBatch } from "@/server/integrations/weather";
import { openMeteoForecastBatch, openMeteoProvider } from "@/server/integrations/weather/openmeteo";
import { reverseGeocode, searchPlaces } from "@/server/integrations/mapbox";
import { WeatherUnavailableError } from "@/lib/weather-errors";

jest.mock("@/lib/logger", () => ({
  createModuleLogger: () => ({
    warn: jest.fn(),
    error: jest.fn(),
    child: () => ({ info: jest.fn(), error: jest.fn() }),
  }),
}));
jest.mock("@/lib/env", () => ({
  env: { useMockWeather: false, mapboxToken: "test" },
  hasMapbox: () => true,
}));
jest.mock("@/server/dal/place-extras");
jest.mock("@/server/dal/weather-cache", () => ({
  readWeatherCacheBatch: jest.fn().mockResolvedValue([]),
  writeWeatherCache: jest.fn(),
  weatherGridKey: (lat: number, lon: number) => [lat, lon].join(","),
}));
jest.mock("@/server/integrations/weather/openmeteo", () => ({
  openMeteoProvider: { getForecast: jest.fn() },
  openMeteoForecastBatch: jest.fn(),
}));

const place = { id: "tallinn", name: "Tallinn", placeName: "Tallinn", lat: 59.4, lon: 24.7 };

afterEach(() => {
  jest.restoreAllMocks();
});

it("renders a placeholder when the image cache loses its connection", async () => {
  jest.mocked(readPlaceExtras).mockRejectedValueOnce(
    new Error("Failed query", { cause: { code: "CONNECT_TIMEOUT" } }),
  );
  await expect(resolveDestinationImageUrl(place)).resolves.toBe(placeholderImageFor(place.id));
});

it("does not hide schema errors as cache misses", async () => {
  jest.mocked(readPlaceExtras).mockRejectedValueOnce(new Error("missing column"));
  await expect(resolveDestinationImageUrl(place)).rejects.toThrow("missing column");
});

it("ignores simulated cached forecasts and never invents live weather", async () => {
  jest.mocked(readWeatherCacheBatch).mockResolvedValueOnce([{
    key: "59.4,24.7", payload: { provider: "yr.no" }, expiresAt: new Date(Date.now() + 1000),
  }]);
  jest.mocked(openMeteoProvider.getForecast).mockRejectedValueOnce(new Error("offline"));
  await expect(fetchWeather(place)).rejects.toBeInstanceOf(WeatherUnavailableError);
  expect(writeWeatherCache).not.toHaveBeenCalled();
});

it("does not fan out a failed batch into individual provider requests", async () => {
  jest.mocked(openMeteoForecastBatch).mockRejectedValueOnce(new Error("offline"));
  await expect(fetchWeatherBatch([place, { lat: 60, lon: 25 }])).resolves.toEqual([null, null]);
  expect(openMeteoProvider.getForecast).not.toHaveBeenCalled();
  expect(writeWeatherCache).not.toHaveBeenCalled();
});

it("bounds both geocoders and avoids repeating the failed precise request", async () => {
  const request = jest.spyOn(global, "fetch").mockRejectedValue(new Error("timeout"));
  await expect(searchPlaces("Helsinki")).resolves.toEqual([]);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0][0]).toContain("api.mapbox.com");
  expect(request.mock.calls[1][0]).toContain("geocoding-api.open-meteo.com");
  for (const [, init] of request.mock.calls) {
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  }
});

it("returns a retryable 503 with the request ID for missing live forecasts", async () => {
  const request = new Request("http://localhost/api/weather", {
    headers: { "x-request-id": "forecast-test" },
  });
  const response = await withApiLog(request, "weather", async () => {
    throw new WeatherUnavailableError();
  });
  expect(response.status).toBe(503);
  expect(response.headers.get("x-request-id")).toBe("forecast-test");
  expect(await response.json()).toMatchObject({
    error: "SERVICE_UNAVAILABLE",
    reason: "WEATHER_UNAVAILABLE",
    requestId: "forecast-test",
  });
});

it("retries a precise timeout only once after the secondary provider misses", async () => {
  const request = jest.spyOn(global, "fetch")
    .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
    .mockResolvedValueOnce(Response.json({ results: [] }))
    .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"));
  await expect(searchPlaces("Helsinki")).resolves.toEqual([]);
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[2][0]).toBe(request.mock.calls[0][0]);
});

it("keeps GPS coordinates and never caches a failed reverse lookup as a city", async () => {
  const request = jest.spyOn(global, "fetch").mockRejectedValue(new Error("offline"));
  await expect(reverseGeocode(64, 26, "fi")).resolves.toMatchObject({
    lat: 64, lon: 26, name: "Valittu sijainti",
  });
  await reverseGeocode(64, 26, "fi");
  expect(request).toHaveBeenCalledTimes(4);
});

it("rejects mock memory entries when switching to live weather", async () => {
  const { env } = await import("@/lib/env");
  const input = { lat: 60.21, lon: 24.91 };
  try {
    Object.assign(env, { useMockWeather: true });
    expect((await fetchWeather(input)).provider).toBe("mock");
  } finally {
    Object.assign(env, { useMockWeather: false });
  }
  jest.mocked(openMeteoProvider.getForecast).mockRejectedValueOnce(new Error("offline"));
  await expect(fetchWeather(input)).rejects.toBeInstanceOf(WeatherUnavailableError);
  expect(writeWeatherCache).not.toHaveBeenCalled();
});

it("batches unique cache keys and preserves positions across hits, duplicates and misses", async () => {
  const a = { lat: 60, lon: 20 };
  const b = { lat: 61, lon: 21 };
  const forecast = await mockWeatherProvider.getForecast(a);
  jest.mocked(readWeatherCacheBatch).mockResolvedValueOnce([{
    key: "60,20", payload: { ...forecast, provider: "open-meteo" }, expiresAt: new Date(Date.now() + 10000),
  }]);
  jest.mocked(openMeteoForecastBatch).mockResolvedValueOnce([null]);
  const result = await fetchWeatherBatch([a, b, a]);
  expect(readWeatherCacheBatch).toHaveBeenCalledTimes(1);
  expect(readWeatherCacheBatch).toHaveBeenCalledWith(["60,20", "61,21"]);
  expect(result.map((w) => w?.place.lat)).toEqual([60, undefined, 60]);
  expect(openMeteoForecastBatch).toHaveBeenCalledWith([{ ...b, index: 1 }]);
});

async function fullForecast(place: { lat: number; lon: number }) {
  const weather = await mockWeatherProvider.getForecast(place);
  const hourly = Array.from({ length: 168 }, (_, i) => ({
    ...weather.hourly![0]!,
    time: `${weather.daily[Math.floor(i / 24)]!.date}T${String(i % 24).padStart(2, "0")}:00`,
  }));
  return { ...weather, hourly, provider: "open-meteo" as const };
}

it("refreshes before expiry without losing the previous good forecast on failure", async () => {
  const p = { lat: 62, lon: 22 };
  const weather = await fullForecast(p);
  jest.mocked(openMeteoForecastBatch).mockResolvedValueOnce([weather]);
  await fetchWeatherBatch([p], "en", "refresh");
  expect(writeWeatherCache).toHaveBeenCalledTimes(1);
  jest.mocked(openMeteoForecastBatch).mockRejectedValueOnce(new Error("offline"));
  expect(await fetchWeatherBatch([p], "en", "refresh")).toEqual([null]);
  expect((await fetchWeatherBatch([p]))[0]?.provider).toBe("open-meteo");
  expect(readWeatherCacheBatch).not.toHaveBeenCalled();
  expect(writeWeatherCache).toHaveBeenCalledTimes(1);
});

it("keeps the previous forecast when a refresh returns incomplete data", async () => {
  const p = { lat: 63, lon: 23 };
  const weather = await fullForecast(p);
  jest.mocked(openMeteoForecastBatch).mockResolvedValueOnce([weather]);
  await fetchWeatherBatch([p], "en", "refresh");

  for (const partial of [
    { daily: [] },
    { daily: weather.daily.slice(1) },
    { hourly: [] },
    { hourly: weather.hourly.slice(0, 1) },
    { hourly: weather.hourly.slice(0, 167) },
  ]) {
    jest.mocked(openMeteoForecastBatch).mockResolvedValueOnce([{ ...weather, ...partial }]);
    expect(await fetchWeatherBatch([p], "en", "refresh")).toEqual([null]);
  }

  expect(writeWeatherCache).toHaveBeenCalledTimes(1);
  const [cached] = await fetchWeatherBatch([p]);
  expect(cached?.daily).toHaveLength(16);
  expect(cached?.hourly).toHaveLength(168);
  expect(readWeatherCacheBatch).not.toHaveBeenCalled();
});
