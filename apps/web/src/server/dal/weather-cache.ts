import "server-only";

import { createModuleLogger } from "@/lib/logger";
import { and, gt, inArray } from "drizzle-orm";
import type { WeatherDto } from "@/lib/types";
import { getDb } from "@/db";
import { weatherCache } from "@/db/schema";

const log = createModuleLogger("server.dal.weather-cache");
/** Keep ≥ cron warm interval (8h) so overnight/daytime warms stay fresh. */
const DB_TTL_MS = 12 * 60 * 60 * 1000; // 12h

export function weatherGridKey(lat: number, lon: number): string {
  return `${lat.toFixed(2)},${lon.toFixed(2)}`;
}

/** Exposed for tests / diagnostics. */
export function weatherCacheTtlMs(): number {
  return DB_TTL_MS;
}

/** One indexed query for all memory misses. Expired and legacy rows stay out. */
export async function readWeatherCacheBatch(keys: string[]) {
  const db = getDb();
  if (!db || !keys.length) return [];
  try {
    return await db
      .select({ key: weatherCache.cacheKey, payload: weatherCache.payload, expiresAt: weatherCache.expiresAt })
      .from(weatherCache)
      .where(and(inArray(weatherCache.cacheKey, keys), gt(weatherCache.expiresAt, new Date())));
  } catch (error) {
    log.warn({ err: error }, "[weather-cache] read failed");
    return [];
  }
}

export async function writeWeatherCache(
  result: WeatherDto,
  provider: string,
): Promise<void> {
  const db = getDb();
  if (!db) return;

  const key = weatherGridKey(result.place.lat, result.place.lon);
  const expiresAt = new Date(Date.now() + DB_TTL_MS);

  try {
    await db
      .insert(weatherCache)
      .values({
        cacheKey: key,
        latitude: result.place.lat,
        longitude: result.place.lon,
        provider,
        payload: result,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: weatherCache.cacheKey,
        set: {
          latitude: result.place.lat,
          longitude: result.place.lon,
          provider,
          payload: result,
          expiresAt,
        },
      });
  } catch (error) {
    log.warn({ err: error }, "[weather-cache] write failed");
  }
}

/** Count non-expired cache rows (for warm job diagnostics). */
export async function countFreshWeatherCache(): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  try {
    const rows = await db
      .select({ id: weatherCache.id })
      .from(weatherCache)
      .where(gt(weatherCache.expiresAt, new Date()))
      .limit(1000);
    return rows.length;
  } catch {
    return 0;
  }
}
