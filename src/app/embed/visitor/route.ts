import { assertSameOrigin } from "@/lib/request";
import { prepareVisitor, visitorTokenHash } from "@/lib/visitor";

// Bootstrap only issues a cookie. The second POST proves it returned without
// admitting a participant, disclosing its token, or consuming a room's quota.
export async function POST(request: Request) {
  try { await assertSameOrigin(); }
  catch { return Response.json({ error: "Origin refused." }, { status: 403 }); }
  if (new URL(request.url).searchParams.get("check") === "1") {
    return Response.json({ ready: Boolean(await visitorTokenHash()) }, { headers: { "Cache-Control": "no-store" } });
  }
  await prepareVisitor();
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
