import "server-only";
import { createHmac } from "node:crypto";
import { db } from "./db";
import { env } from "./env";
import { verifiedEmail } from "./organization-service";
import { emailConfigured, sendMail, type Mail } from "./mail";
import { rateLimit } from "./rate-limit";
import { qaCsv, type ExportQuestion } from "./export";
import { roomExportFile } from "./export-name";
import type { Database } from "./database.types";
export type CloseReceipt = Database["public"]["Tables"]["close_emails"]["Row"];
export function recipientHash(userId: string): string {
  return createHmac("sha256", env().PARTICIPANT_COOKIE_SECRET).update(`close-email:${userId}`).digest("hex");
}
export async function deliverCloseEmail(receipt: CloseReceipt, userId: string, workspaceId: string, code: string): Promise<string> {
  // Delivery can fail independently; nothing after a committed close may make
  // the action claim that closure failed or prevent its page revalidation.
  try {
    if (receipt.recipient_hash !== recipientHash(userId)) return "Only the host who closed the room can retry its email.";
    if (receipt.status === "sent") return "Q&A email sent.";
    if (!emailConfigured()) return "Email delivery is not configured. You can export the Q&A here.";
    const limited = await rateLimit(workspaceId, userId, "email", 5);
    if (limited) return limited.error;
    if (receipt.lease_until && Date.parse(receipt.lease_until) > Date.now()) return "Email is already being sent.";
    if (receipt.first_attempt_at && Date.now() - Date.parse(receipt.first_attempt_at) >= 23 * 3600_000) {
      return "The email retry window has ended. Export the Q&A to avoid sending a possible duplicate.";
    }
    const to = await verifiedEmail(userId);
    if (!to) return "Add and verify a primary email in your account, then retry the Q&A email.";
    const mail: Mail = {
      to, key: `close-room/${receipt.id}`, subject: `Q&A: ${receipt.room_name}`,
      text: `Your room is closed. The Q&A at close is attached as a CSV file.\n\nOpen your room: ${new URL(`/rooms/${code}`, env().APP_URL)}\n\nShare the current answered Q&A with anyone, no account needed: ${new URL(`/r/${code}?view=answered`, env().APP_URL)}`,
      csv: qaCsv(receipt.questions as unknown as ExportQuestion[]),
      fileName: roomExportFile({ code, name: receipt.room_name }).fileName,
    };
    // HMAC protects even a guessable email address if this database leaks.
    const fingerprint = createHmac("sha256", env().PARTICIPANT_COOKIE_SECRET)
      .update(JSON.stringify({ from: env().EMAIL_FROM, ...mail })).digest("hex");
    const claimed = await db().rpc("claim_close_email", {
      p_email_id: receipt.id, p_recipient_hash: recipientHash(userId), p_payload_hash: fingerprint,
    });
    if (claimed.error?.message.includes("email_payload_changed")) {
      return "The email address, sender, or message changed after the first attempt. Export the Q&A; retrying could duplicate an earlier delivery.";
    }
    if (claimed.error) throw claimed.error;
    if (!claimed.data?.id) return "Email is already sent, being sent, or outside its retry window.";
    try {
      const providerId = await sendMail(mail);
      const saved = await db().from("close_emails").update({ status: "sent", provider_id: providerId, lease_until: null }).eq("id", receipt.id);
      if (saved.error) throw saved.error;
      return "Q&A email sent.";
    } catch {
      await db().from("close_emails").update({ status: "pending", lease_until: null }).eq("id", receipt.id).neq("status", "sent");
      return "Could not confirm email delivery. Retry within 23 hours of the first attempt, or export the Q&A.";
    }
  } catch {
    return "The room is closed. Email could not be prepared; retry here or export the Q&A.";
  }
}
