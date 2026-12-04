import { env } from "@/lib/env";
import { googleSlidesEnabled } from "@/lib/google-slides-auth";
import { joinCode } from "@/lib/qr";
import { resolveRoom } from "@/lib/rooms";
import { roomCode } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const absent = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
/** An image Google fetches for an existing public room, never a general QR
 * generator. Recheck existence even when the encoder has a cached PNG. */
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  if (!googleSlidesEnabled()) return absent();
  const parsed = roomCode.safeParse((await params).code);
  if (!parsed.success || !await resolveRoom(parsed.data)) return absent();
  const qr = await joinCode(new URL(`/r/${parsed.data}`, env().APP_URL).href);
  return new Response(Buffer.from(qr.png.split(",")[1], "base64"), { headers: {
    "Content-Type": "image/png", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  } });
}
