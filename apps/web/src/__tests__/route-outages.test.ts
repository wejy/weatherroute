import { findBestDeparture, lookupHourly } from "@/server/services/route-corridor";
import { getRouteWeather } from "@/server/services/location-service";
import { getMapboxRoutes, searchPlaces, reverseGeocode, type MapboxRoute } from "@/server/integrations/mapbox";
import { fetchWeatherBatch } from "@/server/integrations/weather";
import { mockWeatherProvider } from "@/server/integrations/weather/mock";
import { RoutingUnavailableError, WeatherUnavailableError } from "@/lib/weather-errors";

jest.mock("@/server/auth/session", () => ({}));
jest.mock("@/server/integrations/mapbox", () => ({
  getMapboxRoutes: jest.fn(), searchPlaces: jest.fn(), reverseGeocode: jest.fn(),
}));
jest.mock("@/server/integrations/weather", () => ({ fetchWeatherBatch: jest.fn() }));

const route = (alternativeIndex: number): MapboxRoute => ({
  alternativeIndex, profile: "driving", distanceKm: 100, durationSeconds: 5400,
  geometry: [[24, 60], [24.5 + alternativeIndex, 60.5], [25, 61]],
});

beforeEach(() => {
  jest.mocked(searchPlaces).mockImplementation(async (name) => [{
    id: name, name, placeName: name, lat: name === "Start" ? 60 : 61, lon: name === "Start" ? 24 : 25,
  }]);
  jest.mocked(reverseGeocode).mockResolvedValue({
    id: "mid", name: "Mid", placeName: "Mid", lat: 60.5, lon: 24.5,
  });
  jest.mocked(getMapboxRoutes).mockResolvedValue({ code: "Ok", routes: [route(0), route(1), route(2)] });
});

test("directions timeouts never return a straight-line itinerary", async () => {
  jest.mocked(getMapboxRoutes).mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"));
  await expect(getRouteWeather("Start", "End")).rejects.toBeInstanceOf(RoutingUnavailableError);
  expect(fetchWeatherBatch).not.toHaveBeenCalled();
});

test("only complete alternatives compete, retaining their original indices and forecasts", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  jest.mocked(fetchWeatherBatch).mockImplementationOnce(async (places) =>
    places.map((p) => p.lon === 24.5 ? null : weather),
  );
  const result = await getRouteWeather("Start", "End", { altIndex: 2 });
  expect(result.alternativesCompared).toBe(2);
  expect(result.alternatives?.map((a) => a.index)).toEqual([1, 2]);
  expect(result.geometry).toEqual(route(2).geometry);
  expect(fetchWeatherBatch).toHaveBeenCalledTimes(1);
});

test("an outage affecting every route fails without invented forecasts", async () => {
  jest.mocked(fetchWeatherBatch).mockImplementationOnce(async (places) => places.map(() => null));
  await expect(getRouteWeather("Start", "End")).rejects.toBeInstanceOf(WeatherUnavailableError);
});

test("an explicit alternative never silently changes to another corridor", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  jest.mocked(fetchWeatherBatch).mockImplementationOnce(async (places) =>
    places.map((p) => p.lon === 24.5 ? null : weather),
  );
  await expect(getRouteWeather("Start", "End", { altIndex: 0 }))
    .rejects.toBeInstanceOf(WeatherUnavailableError);
});

test("a later trip uses its own daily forecast beyond hourly coverage", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  const day = weather.daily[9]!;
  day.precipitationProbability = 87;
  expect(lookupHourly(weather, `${day.date}T10:00`)?.precipitationProbability).toBe(87);
});

test("a missing ETA day excludes only departures that need it", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  const date = weather.daily.at(-1)!.date;
  const samples = [{ name: "End", role: "destination" as const, lat: 60, lon: 24, t: 1, weather }];
  const window = { startDate: date, endDate: date, startHour: 22, endHour: 23 };
  expect(findBestDeparture(samples, 1, window)?.departureTime).toBe(`${date}T22:00`);
  expect(findBestDeparture(samples, 2, window)).toBeNull();
});

test("a route outside forecast coverage fails instead of using day one", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  jest.mocked(fetchWeatherBatch).mockImplementationOnce(async (places) => places.map(() => weather));
  await expect(getRouteWeather("Start", "End", { startDate: "2099-01-01" }))
    .rejects.toBeInstanceOf(WeatherUnavailableError);
});

test("short routes keep the rainy midpoint in the selected trip score", async () => {
  const weather = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  jest.mocked(getMapboxRoutes).mockResolvedValueOnce({
    code: "Ok",
    routes: [0, 1].map((i) => ({ ...route(i), durationSeconds: 1200, distanceKm: 15 })),
  });
  jest.mocked(fetchWeatherBatch).mockImplementationOnce(async (places) =>
    places.map(({ lat }) => ({
      ...weather,
      hourly: [],
      daily: weather.daily.map((day) => ({
        ...day, precipitationProbability: lat === 60 || lat === 61 ? 0 : 90,
      })),
    })),
  );
  const trip = await getRouteWeather("Start", "End", { altIndex: 0 });
  expect(trip.waypoints).toHaveLength(3);
  expect(trip.alternatives?.find((a) => a.selected)?.dryness).toBe(10);
  expect(trip.dryTripGuarantee).toBe(10);
});
