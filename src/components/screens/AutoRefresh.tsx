"use client";
import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { actionsInFlight } from "@/lib/action-call";

/** Refreshes use the page's normal authorization. Drafts stay in client state. */
export function AutoRefresh({ seconds = 5, paused = false }: { seconds?: number; paused?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  useEffect(() => {
    function refresh() {
      if (document.visibilityState !== "visible" || pending || paused || actionsInFlight()) return;
      start(() => router.refresh());
    }
    const timer = setInterval(refresh, seconds * 1000);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [router, seconds, pending, paused]);
  return null;
}
