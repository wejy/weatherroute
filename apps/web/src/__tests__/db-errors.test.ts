import { isDatabaseUnavailableError, retryDisconnectedRead } from "@/lib/db-errors";

describe("isDatabaseUnavailableError", () => {
  it("detects ECONNREFUSED", () => {
    const err = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
      code: "ECONNREFUSED",
    });
    expect(isDatabaseUnavailableError(err)).toBe(true);
  });

  it("detects CONNECT_TIMEOUT", () => {
    const err = Object.assign(new Error("write CONNECT_TIMEOUT"), {
      code: "CONNECT_TIMEOUT",
    });
    expect(isDatabaseUnavailableError(err)).toBe(true);
  });

  it("detects nested cause", () => {
    const cause = Object.assign(new Error("connection refused"), {
      code: "ECONNREFUSED",
    });
    expect(isDatabaseUnavailableError(new Error("query failed", { cause }))).toBe(
      true,
    );
  });

  it("ignores unrelated errors", () => {
    expect(isDatabaseUnavailableError(new Error("Invalid query"))).toBe(false);
    expect(isDatabaseUnavailableError(new Error("Rate limit exceeded"))).toBe(
      false,
    );
  });
});

describe("retryDisconnectedRead", () => {
  const dropped = new Error("query failed", { cause: { code: "ECONNRESET" } });

  it("reconnects once when a pooled read loses its connection", async () => {
    const read = jest.fn().mockRejectedValueOnce(dropped).mockResolvedValue("row");
    await expect(retryDisconnectedRead(read)).resolves.toBe("row");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("propagates a repeated failure", async () => {
    const read = jest.fn().mockRejectedValue(dropped);
    await expect(retryDisconnectedRead(read)).rejects.toBe(dropped);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each(["CONNECT_TIMEOUT", "23505"])("does not retry %s", async (code) => {
    const read = jest.fn().mockRejectedValue({ code });
    await expect(retryDisconnectedRead(read)).rejects.toEqual({ code });
    expect(read).toHaveBeenCalledTimes(1);
  });
});
