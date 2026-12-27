import { warmWeatherCache } from "@/server/jobs/cron";
import { fetchWeatherBatch } from "@/server/integrations/weather";
import { mockWeatherProvider } from "@/server/integrations/weather/mock";

jest.mock("@/db", () => ({ getDb: () => ({}) }));
jest.mock("@/server/integrations/weather", () => ({ fetchWeatherBatch: jest.fn() }));
jest.mock("@/server/jobs/warm-places", () => ({
  selectWarmPlaces: async () => ({
    places: Array.from({ length: 83 }, (_, i) => ({ lat: i, lon: 25 })),
    counts: { total: 83 },
  }),
}));

test("the warmer refreshes bounded batches and stops on a provider outage", async () => {
  const forecast = await mockWeatherProvider.getForecast({ lat: 60, lon: 24 });
  jest.mocked(fetchWeatherBatch)
    .mockImplementationOnce(async (places) => places.map(() => forecast))
    .mockImplementationOnce(async (places) => places.map(() => null));
  expect(await warmWeatherCache(83)).toBe(40);
  expect(jest.mocked(fetchWeatherBatch).mock.calls.map(([places, , mode]) =>
    [places.length, mode])).toEqual([[40, "refresh"], [40, "refresh"]]);
});
