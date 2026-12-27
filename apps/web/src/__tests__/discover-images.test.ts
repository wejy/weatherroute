import { after } from "next/server";
import { readPlaceThumbnails, readPlaceExtras, upsertPlaceExtrasFromWikipedia } from "@/server/dal/place-extras";
import { fetchWikipediaPlaceSummary } from "@/server/integrations/wikipedia";
import { enrichDestinationImages } from "@/server/services/place-images";

jest.mock("next/server", () => ({ after: jest.fn() }));
jest.mock("@/server/dal/place-extras");
jest.mock("@/server/integrations/wikipedia", () => ({ fetchWikipediaPlaceSummary: jest.fn() }));

const cards = ["curated", "cached", "cold", "static"].map((id) => ({
  id, name: id, placeName: id, lat: 60, lon: 24, imageUrl: "/" + id,
}));

test("fills missing images after responding and keeps static results out of the database", async () => {
  jest.mocked(readPlaceThumbnails).mockResolvedValueOnce([
    { id: "cached", thumbnailUrl: "//example.org/photo" },
    { id: "cold", thumbnailUrl: null },
  ]);
  const result = await enrichDestinationImages(cards, {
    curatedById: new Map([["curated", { imageUrl: "/curated" }]]),
  });
  expect(result.map((d) => d.imageUrl)).toEqual(["/curated", "https://example.org/photo", "/cold", "/static"]);
  expect(readPlaceThumbnails).toHaveBeenCalledTimes(1);
  expect(readPlaceExtras).not.toHaveBeenCalled();
  expect(fetchWikipediaPlaceSummary).not.toHaveBeenCalled();
  const task = jest.mocked(after).mock.calls[0]![0];
  if (typeof task !== "function") throw new Error("Missing background callback");
  jest.mocked(fetchWikipediaPlaceSummary).mockImplementation(async ({ name }) => ({
    title: "Cold", extract: "City", lang: "en", pageUrl: "https://example.org", thumbnailUrl: `https://example.org/${name}`,
  }));
  jest.mocked(upsertPlaceExtrasFromWikipedia).mockResolvedValue(undefined);
  await task();
  expect(fetchWikipediaPlaceSummary).toHaveBeenCalledTimes(2);
  expect(readPlaceExtras).toHaveBeenCalledTimes(1);
  expect(upsertPlaceExtrasFromWikipedia).toHaveBeenCalledTimes(1);
  expect(upsertPlaceExtrasFromWikipedia).toHaveBeenCalledWith("cold", expect.any(Object));

  jest.mocked(readPlaceThumbnails).mockResolvedValueOnce([]);
  const repeat = await enrichDestinationImages([cards[3]!], {});
  expect(repeat[0]?.imageUrl).toBe("https://example.org/static");
  expect(after).toHaveBeenCalledTimes(1);
});

test("a dropped optional DB connection does not block or schedule remote lookups", async () => {
  jest.mocked(readPlaceThumbnails).mockRejectedValueOnce(Object.assign(new Error(), { code: "ECONNRESET" }));
  expect(await enrichDestinationImages(cards, {})).toEqual(cards);
  expect(after).not.toHaveBeenCalled();
});
