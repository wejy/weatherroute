import "server-only";

import { after } from "next/server";
import { isDatabaseUnavailableError } from "@/lib/db-errors";
import { createModuleLogger } from "@/lib/logger";

import { placeholderImageFor } from "@/server/integrations/places/candidates";
import { mapboxStaticImageUrl } from "@/server/integrations/mapbox/static-image";
import { fetchWikipediaPlaceSummary } from "@/server/integrations/wikipedia";
import {
  readPlaceExtras,
  readPlaceThumbnails,
  upsertPlaceExtrasFromWikipedia,
  upsertPlaceExtrasThumbnail,
} from "@/server/dal/place-extras";
import type { DateLocale } from "@/lib/dates";

const log = createModuleLogger("server.services.place-images");
const WIKI_FETCH_MS = 4500;
/** Avoid Wikipedia / Wikimedia 429 on cold discover. */
const WIKI_CONCURRENCY = 2;

function ensureHttps(url: string): string {
  if (url.startsWith("//")) return `https:${url}`;
  if (url.startsWith("http://")) return `https://${url.slice("http://".length)}`;
  return url;
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

function mapboxFallbackUrl(lat: number, lon: number): string | null {
  // Smaller than hero to reduce Static Images bandwidth on discover grids.
  return mapboxStaticImageUrl(lat, lon, {
    width: 480,
    height: 320,
    zoom: 11,
  });
}

/**
 * Resolve a card/hero image for a destination.
 * Order: curated → place_extras → Wikipedia thumb → Mapbox Static → local placeholder.
 */
type ImagePlace = {
  id: string;
  name: string;
  placeName: string;
  lat: number;
  lon: number;
  locale?: DateLocale;
  curatedImageUrl?: string | null;
  staticOnly?: boolean;
};

export async function resolveDestinationImageUrl(input: ImagePlace): Promise<string> {
  if (input.curatedImageUrl) return input.curatedImageUrl;

  let extras;
  try {
    extras = input.staticOnly ? null : await readPlaceExtras(input.id);
  } catch (error) {
    if (!isDatabaseUnavailableError(error)) throw error;
    log.warn({ placeId: input.id }, "Image cache unavailable, using placeholder");
    return placeholderImageFor(input.id);
  }
  if (extras?.thumbnailUrl) {
    return ensureHttps(extras.thumbnailUrl);
  }

  const lang = input.locale === "fi" ? "fi" : "en";

  // Already resolved Wikipedia text for this place — skip another live round-trip
  // (thumb unlikely to appear later); prefer Mapbox static / placeholder.
  const wikiAlreadyCached = Boolean(
    extras?.wikipediaUrl && extras.extractShort,
  );

  const summary = wikiAlreadyCached
    ? null
    : await withTimeout(
        fetchWikipediaPlaceSummary({
          name: input.name || input.placeName,
          lat: input.lat,
          lon: input.lon,
          lang,
        }),
        WIKI_FETCH_MS,
        null,
      );

  if (summary) {
    if (!input.staticOnly) {
      await upsertPlaceExtrasFromWikipedia(input.id, summary).catch(() => undefined);
    }
    if (summary.thumbnailUrl) {
      return ensureHttps(summary.thumbnailUrl);
    }
  }

  const mapboxUrl = mapboxFallbackUrl(input.lat, input.lon);
  if (mapboxUrl) {
    if (!input.staticOnly) {
      await upsertPlaceExtrasThumbnail(input.id, mapboxUrl).catch(() => undefined);
    }
    return mapboxUrl;
  }

  return placeholderImageFor(input.id);
}

// Best effort only. Coalesce overlapping searches and cap work per process.
const pending = new Map<string, ImagePlace>();
const active = new Set<string>();
// CITY_INDEX entries without a places row cannot use the extras table.
const staticThumbnails = new Map<string, { url: string; expires: number }>();

async function fillThumbnails() {
  while (pending.size && active.size < WIKI_CONCURRENCY) {
    const place = pending.values().next().value!;
    pending.delete(place.id);
    active.add(place.id);
    try {
      const url = await resolveDestinationImageUrl(place);
      if (place.staticOnly) {
        if (staticThumbnails.size >= 200) staticThumbnails.delete(staticThumbnails.keys().next().value!);
        staticThumbnails.set(place.id, { url, expires: Date.now() + 60 * 60 * 1000 });
      }
    } catch (error) {
      log.warn({ err: error, placeId: place.id }, "Thumbnail refresh failed");
    } finally {
      active.delete(place.id);
    }
  }
}

/** Search responses only wait for one local read. Cache misses use the supplied
 * placeholders until the background worker has saved a thumbnail. */
export async function enrichDestinationImages<T extends ImagePlace & { imageUrl: string }>(
  destinations: T[],
  opts: {
    locale?: DateLocale;
    curatedById?: Map<string, { imageUrl?: string }>;
  },
): Promise<T[]> {
  const missing = destinations.filter((d) => !opts.curatedById?.get(d.id)?.imageUrl);
  if (!missing.length) return destinations;

  let rows;
  try {
    rows = await readPlaceThumbnails(missing.map((d) => d.id));
  } catch (error) {
    if (!isDatabaseUnavailableError(error)) throw error;
    log.warn("Thumbnail cache unavailable, using placeholders");
    return destinations;
  }

  const images = new Map(rows.map((row) => [row.id, row.thumbnailUrl]));
  const jobs: ImagePlace[] = [];
  for (const { id, name, placeName, lat, lon } of missing) {
    if (images.get(id)) continue;
    const staticOnly = !images.has(id);
    const cached = staticOnly && staticThumbnails.get(id);
    if (cached && cached.expires > Date.now()) {
      images.set(id, cached.url);
      continue;
    }
    jobs.push({ id, name, placeName, lat, lon, locale: opts.locale, staticOnly });
  }
  if (jobs.length) {
    after(async () => {
      for (const job of jobs) {
        if (pending.size >= 60) break;
        if (!active.has(job.id)) pending.set(job.id, job);
      }
      await Promise.all(Array.from({ length: WIKI_CONCURRENCY }, fillThumbnails));
    });
  }

  return destinations.map((d) => {
    const url = images.get(d.id);
    return url ? { ...d, imageUrl: ensureHttps(url) } : d;
  });
}
