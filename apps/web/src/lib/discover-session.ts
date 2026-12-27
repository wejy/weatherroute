import { DISCOVER_PARAM_KEYS, pickParams } from "./discover-query";
import { discoverQuerySchema } from "./validation/schemas";

const KEY = "solviax.discover";

export function rememberDiscover(params: URLSearchParams) {
  try {
    const trip = pickParams(params, DISCOVER_PARAM_KEYS);
    sessionStorage.setItem(KEY, new URLSearchParams(trip).toString());
  } catch {
    // Storage can be disabled in private browsing.
  }
}

export function readDiscover(): URLSearchParams | null {
  try {
    const stored = new URLSearchParams(sessionStorage.getItem(KEY) ?? "");
    const trip = pickParams(stored, DISCOVER_PARAM_KEYS);
    if (!trip.origin && !(trip.lat && trip.lon)) return null;
    if (!discoverQuerySchema.safeParse(trip).success) return null;
    return new URLSearchParams(trip);
  } catch {
    return null;
  }
}

export function forgetDiscover() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Signing out must also work without storage.
  }
}
