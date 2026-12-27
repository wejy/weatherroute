"use client";

import type { ReactNode } from "react";
import { forgetDiscover } from "@/lib/discover-session";

export function SignOutForm({ action, children }: {
  action: () => Promise<void>;
  children: ReactNode;
}) {
  return <form action={action} onSubmit={forgetDiscover}>{children}</form>;
}
