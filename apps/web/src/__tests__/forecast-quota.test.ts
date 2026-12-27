import { withForecastQuota } from "@/server/dal/forecast-quota";
import { WeatherUnavailableError } from "@/lib/weather-errors";

const allowed = { paywalled: false, quota: null };
const denied = { paywalled: true, quota: null };
const options = { consume: true, clientKey: "client", meta: { path: "/routes" } };

test("provider outages leave the search allowance intact", async () => {
  const check = jest.fn().mockResolvedValue(allowed);
  await expect(withForecastQuota(check, options, async () => {
    throw new WeatherUnavailableError();
  })).rejects.toBeInstanceOf(WeatherUnavailableError);
  expect(check.mock.calls).toEqual([[{ ...options, consume: false }]]);
});

test("successful searches consume once after loading and recheck the limit", async () => {
  const check = jest.fn().mockResolvedValue(allowed);
  const load = jest.fn().mockResolvedValue("forecast");
  expect((await withForecastQuota(check, options, load)).result).toBe("forecast");
  expect(check.mock.calls).toEqual([[{ ...options, consume: false }], [options]]);
  expect(check.mock.invocationCallOrder[1]).toBeGreaterThan(load.mock.invocationCallOrder[0]!);
  check.mockResolvedValueOnce(allowed).mockResolvedValueOnce(denied);
  expect((await withForecastQuota(check, options, load)).result).toBeNull();
});

test("paywalls block provider calls and unresolved searches do not consume", async () => {
  const check = jest.fn().mockResolvedValueOnce(denied).mockResolvedValue(allowed);
  const load = jest.fn().mockResolvedValue("pending");
  await withForecastQuota(check, options, load);
  expect(load).not.toHaveBeenCalled();
  await withForecastQuota(check, options, load, () => false);
  expect(check).toHaveBeenCalledTimes(2);
  expect(check).toHaveBeenLastCalledWith({ ...options, consume: false });
});
