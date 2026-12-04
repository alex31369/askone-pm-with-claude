import { embedUrl, readEmbedState, type EmbedVendor } from "./embed";
import { z } from "zod";

export type EmbedBridge = {
  initialCode: string | null;
  /** Meet opened this panel because the user joined an activity someone else
   *  started: an attendee, whose panel shows no host controls. */
  joinedActivity?: boolean;
  /** Meet confirmed the user opened the add-on or started the activity here:
   *  a host's panel, so an attendee marker left by an earlier failure goes. */
  hostOpened?: boolean;
  start(code: string): Promise<void>;
  /** Ends a share this panel started. Resolves true only when the vendor
   *  confirmed it; false means the share may still be live, so the caller
   *  must not put anything private on this document (L2 review round 1). */
  stop(): Promise<boolean>;
  listen(onCode: (code: string) => void, onError: () => void): () => void;
};

type MeetClient = {
  getActivityStartingState(): Promise<{ additionalData?: string }>;
  startActivity(state: { mainStageUrl: string; sidePanelUrl: string; additionalData: string }): Promise<unknown>;
  getFrameOpenReason(): Promise<"UNKNOWN" | "OPEN_ADDON" | "START_ACTIVITY" | "JOIN_ACTIVITY">;
  endActivity(): Promise<void>;
};
export type MeetSdk = { addon: { createAddonSession(options: { cloudProjectNumber: string }): Promise<{
  createSidePanelClient(): Promise<MeetClient>;
  createMainStageClient(): Promise<MeetClient>;
}> } };

export async function connectMeet(sdk: MeetSdk, project: string, origin: string, stage: boolean): Promise<EmbedBridge> {
  const session = await sdk.addon.createAddonSession({ cloudProjectNumber: project });
  const client = await (stage ? session.createMainStageClient() : session.createSidePanelClient());
  const starting = await client.getActivityStartingState();
  // Attendees' side panels open with the room already in their URL, so the
  // invitation path that marks Zoom attendees never runs here; Meet says why
  // the frame opened instead (Meet parity audit, 2026-10-02).
  // A failed query counts as an attendee: wrongly showing host controls lets an
  // attendee replace the call's stage (review L6-1). Hiding them costs a reload,
  // because a later confirmed host reason clears the marker (review L6-2). An
  // answer of UNKNOWN is not a failure and is left alone.
  const reason = stage ? "UNKNOWN" : await client.getFrameOpenReason().catch(() => "FAILED" as const);
  return {
    initialCode: readEmbedState(starting?.additionalData),
    joinedActivity: reason === "JOIN_ACTIVITY" || reason === "FAILED",
    hostOpened: reason === "OPEN_ADDON" || reason === "START_ACTIVITY",
    async start(code) {
      await client.startActivity({
        mainStageUrl: embedUrl(origin, "meet", code, true),
        sidePanelUrl: embedUrl(origin, "meet", code),
        additionalData: JSON.stringify({ version: 1, code }),
      });
    },
    // Only the person who started the activity may end it; Meet refuses others.
    async stop() {
      try { await client.endActivity(); return true; }
      catch { return false; }
    },
    listen: () => () => {},
  };
}

// No meeting-id map, OAuth token, profile, or extra database table. The only
// shared value is the code already safe to put on the call's projector.
export const ZOOM_CAPABILITIES = ["shareApp", "sendAppInvitationToAllParticipants", "sendMessage", "onMessage"] as const;
type MessageHandler = (event: { payload: unknown }) => void;
export type ZoomSdk = {
  config(options: { version: "0.16"; capabilities: (typeof ZOOM_CAPABILITIES)[number][] }): Promise<{ unsupportedApis?: string[] }>;
  shareApp(options: { action: "start" | "stop" }): Promise<unknown>;
  sendAppInvitationToAllParticipants(): Promise<unknown>;
  sendMessage(options: { payload: Record<string, string | number> }): Promise<unknown>;
  onMessage(handler: MessageHandler): void;
  removeEventListener(event: "onMessage", handler: MessageHandler): void;
};
const request = z.object({ type: z.literal("askone:request"), requestId: z.uuid() });
const response = z.object({ type: z.literal("askone:room"), requestId: z.uuid(), state: z.unknown() });

export async function connectZoom(sdk: ZoomSdk): Promise<EmbedBridge> {
  async function configure() {
    const configuration = await sdk.config({ version: "0.16", capabilities: [...ZOOM_CAPABILITIES] });
    if (configuration.unsupportedApis?.some(api => (ZOOM_CAPABILITIES as readonly string[]).includes(api))) {
      throw new Error("Update Zoom to use AskOne in this meeting.");
    }
  }
  await configure();
  let presentingCode: string | null = null;
  return {
    initialCode: null,
    async start(code) {
      // Called only once the identity-free projector is mounted. Sharing a
      // participant screen could otherwise publish its own pending questions.
      // Zoom binds its internal authorization to the current URL. The App
      // Router has moved from the room to the wall without reloading the SDK.
      await configure();
      await sdk.shareApp({ action: "start" });
      presentingCode = code;
      // From here the document belongs to the call, and the presenter's
      // controls leave it the moment this resolves. The invitation is
      // best-effort on purpose: rejecting here would keep those controls and
      // an error on the shared wall, and there is no other surface to report
      // it on — Zoom shows its own invitation and sharing state to the host,
      // who can invite from the meeting's UI.
      await sdk.sendAppInvitationToAllParticipants().catch(() => undefined);
    },
    // The same `shareApp` capability the Marketplace approved, with
    // `action: "stop"` — no new capability (L2). Already-stopped is fine.
    async stop() {
      try { await sdk.shareApp({ action: "stop" }); }
      catch { return false; }
      presentingCode = null;
      return true;
    },
    listen(onCode, onError) {
      const requestId = crypto.randomUUID();
      let accepted = false;
      const handler: MessageHandler = event => {
        const incoming = request.safeParse(event.payload);
        if (incoming.success && presentingCode) {
          void sdk.sendMessage({ payload: { type: "askone:room", requestId: incoming.data.requestId,
            state: JSON.stringify({ version: 1, code: presentingCode }) } }).catch(onError);
        }
        const reply = response.safeParse(event.payload);
        if (!presentingCode && !accepted && reply.success && reply.data.requestId === requestId) {
          const code = readEmbedState(reply.data.state);
          if (code) { accepted = true; onCode(code); }
        }
      };
      sdk.onMessage(handler);
      void sdk.sendMessage({ payload: { type: "askone:request", requestId } }).catch(onError);
      return () => sdk.removeEventListener("onMessage", handler);
    },
  };
}

export type EmbedSession = { vendor: EmbedVendor; bridge: EmbedBridge };
