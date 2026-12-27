import "server-only";

import { isDatabaseUnavailableError } from "@/lib/db-errors";

import { getWikipediaSummaryForPlace } from "@/server/services/wikipedia-summary";
import type { WikipediaSummary } from "@/server/integrations/wikipedia";

export async function getDestinationWikipediaSummary(input: {
  placeId: string;
  name: string;
  lat: number;
  lon: number;
  lang: "en" | "fi";
}): Promise<WikipediaSummary | null> {
  try {
    const { summary } = await getWikipediaSummaryForPlace(input);
    return summary;
  } catch (error) {
    if (!isDatabaseUnavailableError(error)) throw error;
    return null;
  }
}
