import { expect, test } from "@playwright/test";
import { seedDemoSessionCookie } from "./helpers/auth";
import { seedConsentCookie } from "./helpers/consent";

const trip = "/?origin=Kempele&lat=64.91&lon=25.5&weatherGoal=dry&datePreset=weekend";
const helsinki = { id: "hel", name: "Helsinki", placeName: "Helsinki, Finland", lat: 60.17, lon: 24.94 };

test.beforeEach(async ({ context, baseURL }) => {
  await seedConsentCookie(context, baseURL!);
});

test("returning from About restores the search, explicit links take priority", async ({ page }) => {
  let detections = 0;
  await page.route("**/api/geo/coarse**", route => {
    detections++;
    return route.fulfill({ json: { place: helsinki } });
  });
  await page.goto(trip);
  await page.locator('a[href="/about"]:visible').first().click();
  await expect(page).toHaveURL(/\/about/);
  await page.getByTestId("site-brand").first().click();
  await expect(page).toHaveURL(url => url.pathname === "/" &&
    url.searchParams.get("origin") === "Kempele" && url.searchParams.get("weatherGoal") === "dry");
  await expect(page.locator("#origin-location-input")).toHaveValue("Kempele");
  await page.goto("/map?weatherGoal=sun");
  await expect(page).toHaveURL(url => url.searchParams.get("origin") === "Kempele" &&
    url.searchParams.get("weatherGoal") === "sun");
  await page.goto("/?origin=Oulu");
  await expect(page.locator("#origin-location-input")).toHaveValue("Oulu");
  await page.goto("/");
  await expect(page).toHaveURL(url => url.searchParams.get("origin") === "Oulu" && !url.searchParams.has("lat"));
  expect(detections).toBe(0);
});

test("typing cancels pending automatic location detection", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/geo/coarse**", async route => {
    await pending;
    await route.fulfill({ json: { place: helsinki } });
  });
  await page.route("**/api/search?**", route => route.fulfill({ json: { results: [] } }));
  const request = page.waitForRequest("**/api/geo/coarse**");
  await page.goto("/");
  const coarse = await request;
  const aborted = page.waitForEvent("requestfailed", req => req === coarse);
  const input = page.locator("#origin-location-input");
  await input.fill("Kemp");
  release();
  await aborted;
  await expect(input).toHaveValue("Kemp");
});

test("signing out clears the remembered origin", async ({ page, context, baseURL }) => {
  await seedDemoSessionCookie(context, baseURL!);
  await page.route("**/api/geo/coarse**", route => route.fulfill({ json: { place: helsinki } }));
  await page.goto(trip);
  await page.getByTestId("nav-account").click();
  await page.getByRole("button", { name: /Sign out|Kirjaudu ulos/ }).click();
  await expect(page.locator("#origin-location-input")).toHaveValue("Helsinki, Finland");
});
