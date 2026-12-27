import { NextRequest, NextResponse } from "next/server";
import { searchQuerySchema } from "@/lib/validation/schemas";
import { rateLimit } from "@/lib/rate-limit";
import { searchPlaces } from "@/server/integrations/mapbox";
import { CITY_INDEX } from "@/server/integrations/places/city-index";
import { withApiLog } from "@/lib/api-log";

export async function GET(request: NextRequest) {
  return withApiLog(request, "search", async ({ log, ip }) => {
    const limited = await rateLimit(`search:${ip}`, 90);
    if (!limited.ok) {
      return NextResponse.json(
        { error: "Rate limit exceeded" },
        { status: 429 },
      );
    }

    const parsed = searchQuerySchema.safeParse(
      Object.fromEntries(request.nextUrl.searchParams),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid query", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { q, limit, mode, lang, proximityLat, proximityLon } = parsed.data;
    const suggestions = await searchPlaces(q, {
      limit,
      mode,
      lang,
      proximity:
        proximityLat != null && proximityLon != null
          ? { lat: proximityLat, lon: proximityLon }
          : undefined,
    });
    // Proximity can bury a two-letter town like Ii under longer prefix matches.
    const name = q.trim().toLowerCase();
    const exact = name.length === 2
      ? CITY_INDEX.find(city => city.name.toLowerCase() === name)
      : undefined;
    const places = exact
      ? [exact, ...suggestions.filter(place =>
          place.name.toLowerCase() !== name || place.countryCode !== exact.countryCode
        )].slice(0, limit)
      : suggestions;
    log.info(
      { qLen: q.length, mode, results: places.length },
      "search ok",
    );
    return NextResponse.json({ results: places });
  });
}
