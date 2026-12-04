import { demoRoomCode } from "@/lib/demo-config";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Landing } from "@/components/screens/Landing";
import { requestOrigin } from "@/lib/request";
import { currentCaller } from "@/lib/session";
import { joinCode } from "@/lib/qr";
import { HOME_TITLE, PITCH } from "@/lib/metadata";
import { siteUrl } from "@/lib/site-url";
import { homeStructuredData, jsonLd } from "@/lib/structured-data";

/** The title stands alone here: "Home — AskOne" would waste the one line a
 *  search result gives us on the word "Home". */
export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: PITCH,
  alternates: { canonical: "/" },
};

/** The front door. A signed-out visitor gets the landing page; anyone with a
 *  session goes straight to their rooms, because they did not come here to
 *  read about the product they already use. */
export const dynamic = "force-dynamic";

export default async function Home() {
  if (await currentCaller()) redirect("/rooms");
  const origin = await requestOrigin();
  const demoCode = demoRoomCode();
  const demoQr = demoCode ? await joinCode(`${origin}/r/${demoCode}`, false) : undefined;
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(homeStructuredData(siteUrl())) }} />
      <Landing origin={origin} demoCode={demoCode} demoQr={demoQr} />
    </>
  );
}
