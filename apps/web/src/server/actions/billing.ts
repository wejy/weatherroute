"use server";

import { redirect } from "next/navigation";
import { DISCOVER_PARAM_KEYS, pickParams, withQuery } from "@/lib/discover-query";
import { requireUser } from "@/server/auth/session";
import {
  createBillingPortalSession,
  createCheckoutSession,
} from "@/server/billing/checkout";
import { isStripeBillingConfigured, type CheckoutPlan } from "@/server/billing/plans";
import { createModuleLogger } from "@/lib/logger";

const log = createModuleLogger("actions.billing");

function parsePlan(raw: FormDataEntryValue | null): CheckoutPlan | null {
  const v = String(raw || "");
  if (v === "one_time" || v === "monthly" || v === "yearly") return v;
  return null;
}

function isNextRedirect(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "digest" in err &&
    typeof (err as { digest?: unknown }).digest === "string" &&
    String((err as { digest: string }).digest).startsWith("NEXT_REDIRECT")
  );
}

export async function startCheckoutAction(params: Record<string, string>, formData: FormData) {
  const trip = pickParams(params, DISCOVER_PARAM_KEYS);
  const user = await requireUser();
  if (!isStripeBillingConfigured()) {
    redirect(withQuery("/pro?checkout=unavailable", trip));
  }
  const plan = parsePlan(formData.get("plan"));
  if (!plan) {
    redirect(withQuery("/pro?checkout=invalid", trip));
  }
  try {
    const { url } = await createCheckoutSession({
      userId: user.id,
      email: user.email,
      plan,
    });
    redirect(url);
  } catch (err) {
    if (isNextRedirect(err)) throw err;
    log.error({ err, plan, userId: user.id }, "checkout session failed");
    redirect(withQuery("/pro?checkout=error", trip));
  }
}

export async function openBillingPortalAction(params: Record<string, string> = {}) {
  const trip = pickParams(params, DISCOVER_PARAM_KEYS);
  const user = await requireUser();
  if (!process.env.STRIPE_SECRET_KEY?.trim()) {
    redirect(withQuery("/settings?billing=unavailable", trip));
  }
  try {
    const { url } = await createBillingPortalSession({
      userId: user.id,
      email: user.email,
    });
    redirect(url);
  } catch (err) {
    if (isNextRedirect(err)) throw err;
    log.error({ err, userId: user.id }, "billing portal failed");
    redirect(withQuery("/settings?billing=error", trip));
  }
}
