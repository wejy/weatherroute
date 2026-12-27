import { NextRequest } from "next/server";
import { GET } from "@/app/api/search/route";
import { searchPlaces } from "@/server/integrations/mapbox";

jest.mock("@/lib/rate-limit", () => ({ rateLimit: async () => ({ ok: true }) }));
jest.mock("@/server/integrations/mapbox", () => ({ searchPlaces: jest.fn() }));

test("Ii comes before nearby prefix matches even when the provider omits it", async () => {
  jest.mocked(searchPlaces).mockResolvedValue([
    { id: "iittala", name: "Iittala", placeName: "Iittala, Finland", lat: 61.09, lon: 24.14 },
  ]);
  const response = await GET(new NextRequest(
    "http://localhost/api/search?q=ii&limit=8&mode=precise&lang=fi&proximityLat=60.1699&proximityLon=24.9384",
  ));
  const { results } = await response.json();
  expect(results).toMatchObject([{ name: "Ii", countryCode: "FI" }, { name: "Iittala" }]);
});
