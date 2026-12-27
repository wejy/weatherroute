"use server";

import { DISCOVER_PARAM_KEYS, pickParams, tripLoginHref, withQuery } from "@/lib/discover-query";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  DISCOVER_DISPLAY_COOKIE,
  DISCOVER_DISPLAY_OPTIONS,
  getDiscoverTierForSettings,
} from "@/server/dal/discover-limits";
import {
  writeSameCountryOnlyPreference,
} from "@/server/dal/user-prefs";
import { getCurrentUser, signOut } from "@/server/auth/session";
import { DISCOVER_PRO_DISPLAY_MAX } from "@/lib/distance";

export async function saveDiscoverDisplayAction(
  trip: Record<string, string>,
  formData: FormData,
) {
  const user = await getCurrentUser();
  if (!user) {
    redirect(tripLoginHref("/settings", trip));
  }

  const raw = Number(formData.get("display"));
  if (!DISCOVER_DISPLAY_OPTIONS.includes(raw as (typeof DISCOVER_DISPLAY_OPTIONS)[number])) {
    redirect(withQuery("/settings?error=display", pickParams(trip, DISCOVER_PARAM_KEYS)));
  }

  const { tier } = await getDiscoverTierForSettings();
  // Free users may store preference, but discover clamps to 20 until Pro.
  const value = Math.min(DISCOVER_PRO_DISPLAY_MAX, Math.max(10, raw));
  if (tier === "free" && value > 20) {
    // Still save preference for after upgrade, but OK
  }

  const jar = await cookies();
  jar.set(DISCOVER_DISPLAY_COOKIE, String(value), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
  });

  revalidatePath("/");
  revalidatePath("/map");
  revalidatePath("/settings");
  redirect(withQuery("/settings?saved=1", pickParams(trip, DISCOVER_PARAM_KEYS)));
}

export async function saveSameCountryOnlyAction(
  trip: Record<string, string>,
  formData: FormData,
) {
  const user = await getCurrentUser();
  if (!user) {
    redirect(tripLoginHref("/settings", trip));
  }

  const enabled = formData.get("sameCountryOnly") === "on";
  await writeSameCountryOnlyPreference(user.id, enabled);

  revalidatePath("/");
  revalidatePath("/map");
  revalidatePath("/settings");
  redirect(withQuery("/settings?saved=1", pickParams(trip, DISCOVER_PARAM_KEYS)));
}

export async function settingsSignOutAction() {
  await signOut();
  redirect("/");
}
