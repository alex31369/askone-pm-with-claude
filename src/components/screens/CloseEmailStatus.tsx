"use client";
import { useState, useTransition } from "react";
import { retryCloseEmail } from "@/app/email-actions";
import { attempt } from "@/lib/action-call";
import { Btn, Cluster, Label } from "@/components/kit";

export function CloseEmailStatus({ code, sent, configured, canRetry }: { code: string; sent: boolean; configured: boolean; canRetry: boolean }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return <Cluster>
    <Label>{sent ? "Q&A email sent" : configured ? "Q&A email not yet confirmed" : "Email delivery is not configured"}</Label>
    {!sent && configured && canRetry && <Btn variant="ghost" size="sm" disabled={pending} onClick={() => start(async () => {
      const result = await attempt(() => retryCloseEmail(code));
      setMessage("error" in result ? result.error : result.message);
    })}>{pending ? "Sending..." : "Retry Q&A email"}</Btn>}
    {message && <span role="status">{message}</span>}
  </Cluster>;
}
