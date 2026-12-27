afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  jest.resetModules();
});

async function rateLimiter(mode: "development" | "production") {
  jest.replaceProperty(process, "env", {
    ...process.env,
    NODE_ENV: mode,
    UPSTASH_REDIS_REST_URL: "https://redis.invalid",
    UPSTASH_REDIS_REST_TOKEN: "test",
  });
  return (await import("@/lib/rate-limit")).rateLimit;
}

test("development uses local limits during the cooldown and retries after 30 seconds", async () => {
  jest.useFakeTimers();
  const request = jest.spyOn(global, "fetch").mockRejectedValue(new Error("offline"));
  const limit = await rateLimiter("development");
  expect((await limit("search", 1)).ok).toBe(true);
  expect((await limit("search", 1)).ok).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(30_001);
  request.mockResolvedValueOnce(Response.json([{ result: 1 }, { result: 60 }]));
  expect((await limit("search", 1)).ok).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});

test("production continues to fail closed without a local cooldown", async () => {
  const request = jest.spyOn(global, "fetch").mockRejectedValue(new Error("offline"));
  const limit = await rateLimiter("production");
  expect((await limit("search")).ok).toBe(false);
  expect((await limit("search")).ok).toBe(false);
  expect(request).toHaveBeenCalledTimes(2);
});
