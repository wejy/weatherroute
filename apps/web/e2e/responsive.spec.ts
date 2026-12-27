import { expect, type Page, test } from "@playwright/test";
import { clearDemoSessionCookie, seedDemoSessionCookie } from "./helpers/auth";
import { seedConsentCookie } from "./helpers/consent";

/** Viewport width buckets used for responsive assertions. */
function widthBucket(page: Page): "mobile" | "tablet" | "desktop" {
  const w = page.viewportSize()?.width ?? 1280;
  if (w < 768) return "mobile";
  if (w < 1024) return "tablet";
  return "desktop";
}

test.describe("responsive chrome", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await seedConsentCookie(context, baseURL ?? "http://127.0.0.1:3100");
  });

  test("home shows brand and correct primary nav for viewport", async ({
    page,
  }) => {
    await page.goto("/");
    const brand = page.getByRole("banner").getByTestId("site-brand");
    await expect(brand).toBeVisible();
    await expect(brand).toContainText(/Solviax\.app/i);

    const bucket = widthBucket(page);
    if (bucket === "mobile") {
      await expect(page.getByTestId("bottom-nav")).toBeVisible();
      await expect(page.getByTestId("top-nav-links")).toBeHidden();
    } else {
      // md+ shows top links; bottom nav stays until lg
      await expect(page.getByTestId("top-nav-links")).toBeVisible();
      if (bucket === "desktop") {
        const bottom = page.getByTestId("bottom-nav");
        const w = page.viewportSize()?.width ?? 0;
        if (w >= 1024) {
          await expect(bottom).toBeHidden();
        } else {
          await expect(bottom).toBeVisible();
        }
      }
    }
  });

  test("place search explains a rate limit and recovers on the next edit", async ({ page }) => {
    const message = page.getByRole("alert").filter({ hasText: /Too many searches|Liian monta hakua/ });
    await page.route("**/api/search?**", route => route.fulfill({ status: 429, json: {} }));
    await page.goto("/?origin=Helsinki&lat=60.17&lon=24.94");
    const input = page.locator("#origin-location-input");
    await input.fill("kempele");
    await expect(message).toBeVisible();
    const submitted = page.waitForResponse(/api\/search.*limit=1/);
    await input.press("Enter");
    await submitted;
    await expect(message).toBeVisible();
    await page.route("**/api/search?q=Ii&**", route => route.fulfill({
      json: { results: [{ id: "ii", name: "Ii", placeName: "Ii, Finland", lat: 65.32, lon: 25.37 }] },
    }));
    await input.fill("Ii");
    await expect(page.getByRole("option", { name: /Ii, Finland/ })).toBeVisible();
    await expect(message).toBeHidden();
  });

  test("home weather filters are interactive", async ({ page }) => {
    // Seed origin so coarse geo cannot race the chip; USE_MOCKS gate allows
    // active discover without SoftPaywall (no DB quota).
    await page.goto(
      "/?origin=Helsinki&lat=60.17&lon=24.94&weatherGoal=best&distance=neighborhood&datePreset=weekend&mode=driving",
    );
    const filters = page.getByTestId("weather-filters");
    await expect(filters).toBeVisible();

    const sun = filters.getByTestId("weather-filter-sun");
    await expect(sun).toBeVisible();
    await sun.click();
    await expect(page).toHaveURL(/weatherGoal=sun/);
    await expect(sun).toHaveAttribute("aria-pressed", "true");
    const recommendation = page.getByRole("note").filter({ hasText: /Top destination|Ykköskohde/ });
    await expect(recommendation).toContainText(/Helsinki · .*min (of sunshine|aurinkoa)/);
    await expect(recommendation).toContainText(/Best day to visit|Paras vierailupäivä/);
    await expect(recommendation).toContainText(/Demo forecast|Esimerkkiennuste/);
    await expect(page.getByText(/Most forecast sunshine hours|Eniten ennustettuja auringonpaistetunteja/)).toBeVisible();
    await expect(page.getByText(/h \d+ min (of sunshine|aurinkoa)/).first()).toBeVisible();
  });
  test("map page layout adapts", async ({ page }) => {
    await page.goto("/map");
    await expect(page.getByTestId("map-page")).toBeVisible();

    const bucket = widthBucket(page);
    if (bucket === "mobile") {
      await expect(page.getByTestId("bottom-nav")).toBeVisible();
      // Side nav is desktop-oriented; on mobile filters live in floating UI
      await expect(page.getByTestId("map-side-nav")).toBeHidden();
    } else if (bucket === "desktop") {
      const w = page.viewportSize()?.width ?? 0;
      if (w >= 1024) {
        await expect(page.getByTestId("map-side-nav")).toBeVisible();
      }
    }
  });

  test("routes page shows endpoint form", async ({ page }) => {
    await page.goto("/routes");
    // Empty /routes may be need-destination or paywall; form is always present.
    await expect(
      page.locator(
        '[data-testid="routes-page"], [data-testid="routes-page-need-destination"], [data-testid="routes-page-paywall"]',
      ),
    ).toBeVisible();
    await expect(page.getByTestId("route-endpoints-form")).toBeVisible();
  });

  const trip = new URLSearchParams({
    origin: "Kempele", lat: "64.91", lon: "25.5", weatherGoal: "dry",
    distance: "neighborhood", datePreset: "weekend",
  });
  const hasTrip = (url: URL) => Array.from(trip).every(([key, value]) => url.searchParams.get(key) === value);

  const returnsToSettings = (url: URL) => {
    const next = new URL(url.searchParams.get("next") ?? "/", url);
    return url.pathname === "/login" && next.pathname === "/settings" && hasTrip(next) && !next.searchParams.has("saved");
  };

  for (const field of ["sameCountryOnly", "display"]) {
    test(`saving ${field} settings preserves the Discover search`, async ({ page, context, baseURL }) => {
      await seedDemoSessionCookie(context, baseURL!);
      await page.goto("/?" + trip);
      await page.getByTestId("nav-account").click();
      const control = page.locator(`[name="${field}"]`);
      if (field === "display") await control.selectOption("10");
      else await control.check();
      await page.locator("form").filter({ has: control }).getByRole("button").click();
      await expect(page).toHaveURL(url => url.searchParams.get("saved") === "1" && hasTrip(url));
      if (field === "display") await expect(control).toHaveValue("10");
      await page.getByTestId("site-brand").first().click();
      await expect(page).toHaveURL(url => url.pathname === "/" && !url.searchParams.has("saved") && hasTrip(url));
      await expect(page.locator("#origin-location-input")).toHaveValue("Kempele");
    });
  }

  test("Settings keeps the trip through sign-in, Pro and session expiry", async ({ page, context, baseURL }) => {
    await page.goto("/settings?" + trip + "&saved=1");
    await page.locator('main a[href^="/login?next="]').first().click();
    await expect(page).toHaveURL(returnsToSettings);
    await page.locator("main form button[type=submit]").first().click();
    await expect(page).toHaveURL(url => url.pathname === "/settings" && hasTrip(url));
    await page.locator('main a[href^="/pro?"]').first().click();
    await expect(page).toHaveURL(url => url.pathname === "/pro" && hasTrip(url));
    await page.locator('main a[href^="/settings?"]').first().click();
    await expect(page).toHaveURL(url => url.pathname === "/settings" && hasTrip(url));
    await clearDemoSessionCookie(context, baseURL!);
    await page.locator("form").filter({ has: page.locator('select[name="display"]') }).getByRole("button").click();
    await expect(page).toHaveURL(returnsToSettings);
  });

  test("discover query params survive map navigation", async ({ page }) => {
    await page.goto(
      "/?origin=Helsinki&lat=60.17&lon=24.94&weatherGoal=dry&distance=semi&datePreset=weekend",
    );
    const mapLink = page
      .getByTestId("weather-filters")
      .getByRole("link", { name: /map|kartta/i });
    if (await mapLink.count()) {
      await mapLink.first().click();
    } else {
      const navMap = page
        .locator('[data-testid="bottom-nav"], [data-testid="top-nav-links"]')
        .getByRole("link", { name: /map|kartta/i })
        .first();
      await expect(navMap).toBeVisible();
      await navMap.click();
    }
    await expect(page).toHaveURL(/\/map/);
    await expect(page).toHaveURL(/weatherGoal=dry/);
    await expect(page).toHaveURL(/origin=Helsinki/);
    await expect(page).toHaveURL(/distance=semi/);
  });
});

test("filter feedback keeps results visible without prefetching every pin", async ({ page, baseURL }) => {
  await seedConsentCookie(page.context(), baseURL ?? "http://127.0.0.1:3100");
  const wiki: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/wikipedia") wiki.push(req.url());
  });
  await page.route("**/fonts.googleapis.com/**", (route) => route.abort());
  await page.goto("/?origin=Helsinki&lat=60.17&lon=24.94&weatherGoal=best&distance=neighborhood");
  const chip = page.getByTestId("weather-filter-sun");
  const first = page.locator('a[href^="/destinations/"]').first();
  await expect(first).toBeVisible();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/*weatherGoal=sun*", async (route) => {
    await wait;
    await route.continue();
  });
  try {
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("weather-filters")).toHaveAttribute("aria-busy", "true");
    await expect(first).toBeVisible();
  } finally {
    release();
  }
  await expect(page).toHaveURL(/weatherGoal=sun/);
  await expect(page.getByTestId("weather-filters")).toHaveAttribute("aria-busy", "false");
  expect(wiki).toEqual([]);
});
