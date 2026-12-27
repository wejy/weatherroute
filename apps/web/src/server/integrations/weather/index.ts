import "server-only";

import { createModuleLogger } from "@/lib/logger";
import { env } from "@/lib/env";
import { WeatherUnavailableError } from "@/lib/weather-errors";
import type { WeatherDto } from "@/lib/types";
import { localizeDayLabels, type DateLocale } from "@/lib/dates";
import {
  getDictionary,
  translateCondition,
  translateUv,
} from "@solviax/i18n";
import {
  readWeatherCacheBatch,
  writeWeatherCache,
  weatherGridKey,
} from "@/server/dal/weather-cache";
import { FORECAST_DAYS, FORECAST_HOURS } from "./types";
import { mockWeatherProvider } from "./mock";
import { openMeteoForecastBatch, openMeteoProvider } from "./openmeteo";

const log = createModuleLogger("server.integrations.weather");
const memoryCache = new Map<string, { expiresAt: number; value: WeatherDto }>();
const CACHE_TTL_MS = 10 * 60 * 1000;

// Keep the long-running process bounded even when warming thousands of grids.
const MAX_GRIDS = 500;

function keepInMemory(key: string, value: WeatherDto, expiresAt = Infinity) {
  memoryCache.delete(key);
  if (memoryCache.size >= MAX_GRIDS) memoryCache.delete(memoryCache.keys().next().value!);
  memoryCache.set(key, { value, expiresAt: Math.min(expiresAt, Date.now() + CACHE_TTL_MS) });
}

function remember(result: WeatherDto) {
  keepInMemory(weatherGridKey(result.place.lat, result.place.lon), result);
  if (!env.useMockWeather) return writeWeatherCache(result, result.provider);
}

function forLocale(result: WeatherDto, locale: DateLocale = "en"): WeatherDto {
  const withDays = localizeDayLabels(result, locale);
  const dict = getDictionary(locale);
  return {
    ...withDays,
    current: {
      ...withDays.current,
      conditionLabel: translateCondition(dict, withDays.current.condition),
      uvLabel: translateUv(dict, withDays.current.uvIndex),
    },
    daily: withDays.daily.map((d) => ({
      ...d,
      conditionLabel: translateCondition(dict, d.condition),
    })),
    hourly: withDays.hourly?.map((h) => ({
      ...h,
      conditionLabel: translateCondition(dict, h.condition),
    })),
  };
}

function usable(value: WeatherDto) {
  return value?.provider === (env.useMockWeather ? "mock" : "open-meteo")
    && value.daily?.some((day) => day.sunshineHours != null)
    && value.hourly?.some((hour) => hour.precipitationMm != null);
}

type ForecastPlace = { lat: number; lon: number; name?: string };

async function cachedForecasts(places: ForecastPlace[]) {
  const keys = places.map((p) => weatherGridKey(p.lat, p.lon));
  const hits = new Map<string, WeatherDto>();
  const missing: string[] = [];
  for (const key of new Set(keys)) {
    const row = memoryCache.get(key);
    if (row && row.expiresAt > Date.now() && usable(row.value)) {
      hits.set(key, row.value);
    } else {
      memoryCache.delete(key);
      missing.push(key);
    }
  }
  if (!env.useMockWeather && missing.length) {
    for (const row of await readWeatherCacheBatch(missing)) {
      const value = row.payload as WeatherDto;
      if (!usable(value)) continue;
      keepInMemory(row.key, value, row.expiresAt.getTime());
      hits.set(row.key, value);
    }
  }
  return keys.map((key) => hits.get(key) ?? null);
}

export async function fetchWeather(input: {
  lat: number;
  lon: number;
  name?: string;
  locale?: DateLocale;
}): Promise<WeatherDto> {
  const locale = input.locale ?? "en";
  const [cached] = await cachedForecasts([input]);
  if (cached) return forLocale(cached, locale);

  let result: WeatherDto;

  if (env.useMockWeather) {
    result = await mockWeatherProvider.getForecast(input);
  } else {
    try {
      result = await openMeteoProvider.getForecast(input);
    } catch (error) {
      log.warn({ err: error }, "[weather] forecast unavailable");
      throw new WeatherUnavailableError();
    }
  }

  void remember(result);
  return forLocale(result, locale);
}

/**
 * Fetch many forecasts: memory + DB cache hits first, then Open-Meteo batch.
 */
export async function fetchWeatherBatch(
  places: ForecastPlace[],
  locale: DateLocale = "en",
  mode: "normal" | "refresh" = "normal",
): Promise<Array<WeatherDto | null>> {
  if (places.length === 0) return [];

  const results: Array<WeatherDto | null> = mode === "refresh"
    ? Array(places.length).fill(null)
    : await cachedForecasts(places);
  const missing: Array<ForecastPlace & { index: number }> = [];
  places.forEach((place, index) => {
    const hit = results[index];
    if (hit) results[index] = forLocale(hit, locale);
    else missing.push({ ...place, index });
  });

  if (missing.length === 0) return results;

  if (env.useMockWeather) {
    await Promise.all(
      missing.map(async (m) => {
        try {
          const w = await mockWeatherProvider.getForecast(m);
          remember(w);
          results[m.index] = forLocale(w, locale);
        } catch {
          results[m.index] = null;
        }
      }),
    );
    return results;
  }

  try {
    const batch = await openMeteoForecastBatch(missing);
    const writes = [];
    for (let j = 0; j < missing.length; j++) {
      const m = missing[j]!;
      const w = batch[j] ?? null;
      // A partial response may help a live search, but must not replace a
      // complete cached trip during a scheduled refresh.
      if (
        mode === "refresh" &&
        (!w || !usable(w) || w.daily.length < FORECAST_DAYS || (w.hourly?.length ?? 0) < FORECAST_HOURS)
      ) {
        continue;
      }
      if (w) {
        const aligned: WeatherDto = {
          ...w,
          place: {
            ...w.place,
            lat: m.lat,
            lon: m.lon,
            placeName: m.name ?? w.place.placeName,
            name: m.name?.split(",")[0]?.trim() || w.place.name,
          },
        };
        writes.push(remember(aligned));
        results[m.index] = forLocale(aligned, locale);
      } else {
        results[m.index] = null;
      }
    }
    if (mode === "refresh") await Promise.all(writes);
  } catch (error) {
    // Avoid multiplying a provider outage into one request per destination.
    // Already cached forecasts remain available in their original positions.
    log.warn({ err: error, missing: missing.length }, "[weather] batch failed");
  }

  return results;
}
