import { expect, test } from "@playwright/test";
import { seedConsentCookie } from "./helpers/consent";

test("route submission uses coordinates while the catalog lookup is pending", async ({
  page, context, baseURL,
}) => {
  await seedConsentCookie(context, baseURL!);
  const city = {
    id: "place.123",
    name: "Tampere",
    placeName: "Tampere, Finland",
    lat: 61.498,
    lon: 23.761,
  };
  await page.route("**/api/search?**", route =>
    route.fulfill({ json: { results: [city] } }),
  );
  // Keep the optional catalog request pending until the navigation is observed.
  await page.route("**/api/places/resolve?**", () => {});
  await page.goto("/routes");
  await page.locator("#route-to").fill("Tampere");
  const lookup = page.waitForRequest("**/api/places/resolve?**");
  await page.getByRole("option", { name: /Tampere/ }).first().click();
  await lookup;
  await page.getByRole("button", { name: /Show route|Näytä reitti/i }).click();
  await expect(page).toHaveURL(url =>
    url.searchParams.get("toLat") === String(city.lat) &&
    url.searchParams.get("toLon") === String(city.lon),
  );
});
