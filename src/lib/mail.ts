import "server-only";
import { env } from "./env";

export type Mail = { to: string; subject: string; text: string; csv: string; fileName: string; key: string };
export function emailConfigured(): boolean { return !!env().RESEND_API_KEY && !!env().EMAIL_FROM; }
/** The provider's idempotency window is 24 hours; callers stop uncertain retries at 23. */
export async function sendMail(mail: Mail): Promise<string> {
  const config = env();
  if (!config.RESEND_API_KEY || !config.EMAIL_FROM) throw new Error("email_not_configured");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${config.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": mail.key },
    body: JSON.stringify({ from: config.EMAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text,
      attachments: [{ filename: mail.fileName, content: Buffer.from(mail.csv, "utf8").toString("base64") }] }),
  });
  if (!response.ok) throw new Error("email_delivery_unconfirmed");
  const result = await response.json() as { id?: string };
  if (!result.id) throw new Error("email_delivery_unconfirmed");
  return result.id;
}
