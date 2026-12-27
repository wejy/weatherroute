import type { DiscoverResultDto } from "@/lib/types";
import type { PublicQuotaStatus } from "./quota";

type Access = { paywalled: boolean; quota: PublicQuotaStatus | null };
type Options = { consume: boolean; clientKey?: string; meta?: Record<string, unknown> };

/** Check before provider work, then enforce the limit again when spending.
 * Never return a result if another request took the last credit meanwhile. */
export async function withForecastQuota<T>(
  check: (options: Options) => Promise<Access>,
  options: Options,
  load: () => Promise<T>,
  chargeable: (result: T) => boolean = () => true,
) {
  const access = await check({ ...options, consume: false });
  if (access.paywalled) return { gate: access, result: null };

  const result = await load();
  const gate = options.consume && chargeable(result)
    ? await check(options)
    : access;
  return { gate, result: gate.paywalled ? null : result };
}

export function chargeableDiscover(result: DiscoverResultDto): boolean {
  return result.origin.id !== "pending" && !result.forecastUnavailable;
}
