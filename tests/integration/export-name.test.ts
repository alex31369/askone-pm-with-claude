import { afterAll, describe, expect, it } from "vitest";
import { roomExportFile } from "@/lib/export-name";
import { SERVER, REASON_TO_SKIP, makeWorkspace, makeRoom, fakeHash, dropWorkspaces } from "./support/project";

// Real development room/receipt storage and rename RPC, real filename helper.
// Fake Clerk identity; no HTTP download, Clerk lookup or email is performed.
describe.skipIf(REASON_TO_SKIP)("export names across room renaming", () => {
  const owned: string[] = [];
  afterAll(() => dropWorkspaces(owned));

  it("uses the current name for downloads and the close-time name for the receipt, retaining the code", async () => {
    const workspace = await makeWorkspace(); owned.push(workspace.id);
    const room = await makeRoom(workspace.id, { name: "Café office hours" });
    const closed = await SERVER.rpc("close_room", { p_room_id: room.id, p_recipient_hash: fakeHash() });
    expect(closed.error).toBeNull();
    const renamed = await SERVER.rpc("update_room_name", { p_room_id: room.id, p_name: "Product office hours" });
    expect(renamed.error).toBeNull();
    const receipt = await SERVER.from("close_emails").select("room_name").eq("id", closed.data!.id).single();
    expect(receipt.error).toBeNull();
    expect(roomExportFile(renamed.data!).fileName).toBe(`askone-${room.code}-product-office-hours.csv`);
    expect(roomExportFile(renamed.data!, "surveys").fileName).toBe(`askone-${room.code}-product-office-hours-surveys.csv`);
    expect(roomExportFile({ code: room.code, name: receipt.data!.room_name }).fileName)
      .toBe(`askone-${room.code}-cafe-office-hours.csv`);
  });
});
