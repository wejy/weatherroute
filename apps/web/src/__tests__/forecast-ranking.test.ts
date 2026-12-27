import { openMeteoProvider } from "@/server/integrations/weather/openmeteo";
import { summarizePeriod } from "@/server/services/weather-service";

jest.mock("@/server/auth/session", () => ({}));
jest.mock("@/server/dal/usage", () => ({ recordUsageEvent: jest.fn() }));

afterEach(() => {
  jest.restoreAllMocks();
});

test("Open-Meteo totals use hours, surface a storm and omit a missing high", async () => {
  const request = jest.spyOn(global, "fetch").mockResolvedValue(Response.json({
    latitude: 60, longitude: 24,
    current: { weather_code: 0 },
    daily: {
      time: ["2026-07-04", "2026-07-05", "2026-07-06"],
      weather_code: [0, 95, 0],
      temperature_2m_max: [20, 17, null],
      temperature_2m_min: [10, 8, 5],
      sunshine_duration: [28800, 2700, 0],
      precipitation_sum: [0, 6, 0],
      precipitation_probability_max: [0, 90, 0],
      precipitation_hours: [0, 3, 0],
      wind_speed_10m_max: [10, 43, 0],
    },
  }));
  const weather = await openMeteoProvider.getForecast({ lat: 60, lon: 24 });
  const fields = new URL(String(request.mock.calls[0]![0])).searchParams.get("daily")?.split(",");
  expect(fields).toEqual(expect.arrayContaining(["sunshine_duration", "precipitation_hours", "wind_speed_10m_max"]));
  expect(weather.daily).toHaveLength(2);
  expect(weather.daily[1]).toMatchObject({ precipitationHours: 3, windSpeedMaxKmh: 43 });
  expect(summarizePeriod(weather, {
    label: "Weekend", rangeLabel: "4–5 July", startDate: "2026-07-04", endDate: "2026-07-05",
  })).toMatchObject({ sunshineHours: 8.75, precipitationMm: 6, condition: "storm" });
});
