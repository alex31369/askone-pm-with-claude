import { connectMeet, connectZoom, type EmbedBridge } from "./embed-bridge";
import type { EmbedVendor } from "./embed";

// One session per document, including React StrictMode's effect replay. Vendor
// scripts never enter the normal room's import graph. A rejected init may retry.
let session: Promise<EmbedBridge> | undefined;
export function loadEmbedSdk(vendor: EmbedVendor, project: string | undefined, stage: boolean) {
  return session ??= (async () => {
    if (vendor === "meet") {
      if (!project) throw new Error("Google Meet setup is not complete. Open the room link in a browser.");
      const { meet } = await import("@googleworkspace/meet-addons/meet.addons");
      return connectMeet(meet, project, window.location.origin, stage);
    }
    const { default: zoom } = await import("@zoom/appssdk");
    return connectZoom(zoom);
  })().catch(error => { session = undefined; throw error; });
}
