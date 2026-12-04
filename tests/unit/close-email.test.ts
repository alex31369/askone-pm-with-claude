import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ email: vi.fn(), rpc: vi.fn(), send: vi.fn(), limit: vi.fn(), from: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.example", EMAIL_FROM: "qa@example.com", PARTICIPANT_COOKIE_SECRET: "test-secret".repeat(4) }) }));
vi.mock("@/lib/organization-service", () => ({ verifiedEmail: mocks.email }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.limit }));
vi.mock("@/lib/mail", () => ({ emailConfigured: () => true, sendMail: mocks.send }));
vi.mock("@/lib/db", () => ({ db: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
import { deliverCloseEmail, recipientHash, type CloseReceipt } from "@/lib/close-email";
import { CSV_HEADER } from "@/lib/export";
const receipt = () => ({ id: "receipt", room_name: "Room", recipient_hash: recipientHash("host"), status: "pending", questions: [], lease_until: null, first_attempt_at: null } as unknown as CloseReceipt);
beforeEach(() => { vi.clearAllMocks(); mocks.limit.mockResolvedValue(null); mocks.email.mockResolvedValue("host@example.com"); mocks.rpc.mockResolvedValue({ data: null, error: null }); });
describe("email failures never invalidate a committed close", () => {
  it("catches Clerk lookup failure", async () => { mocks.email.mockRejectedValue(new Error("Clerk offline")); await expect(deliverCloseEmail(receipt(),"host","ws","ABC123")).resolves.toContain("room is closed"); });
  it("catches lease claim failure", async () => { mocks.rpc.mockResolvedValue({ error: new Error("Database offline") }); await expect(deliverCloseEmail(receipt(),"host","ws","ABC123")).resolves.toContain("room is closed"); });
  it("shares throttling before provider preparation", async () => {
    mocks.limit.mockResolvedValue({ error: "Wait" }); expect(await deliverCloseEmail(receipt(),"host","ws","ABC123")).toBe("Wait");
    expect(mocks.email).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
  });
  it("skips already-sent messages without contacting Clerk", async () => {
    expect(await deliverCloseEmail({ ...receipt(), status: "sent" },"host","ws","ABC123")).toContain("sent"); expect(mocks.email).not.toHaveBeenCalled();
  });
  it("stops changed-payload retries with an explanation", async () => {
    mocks.rpc.mockResolvedValue({ error: { message: "email_payload_changed" } });
    expect(await deliverCloseEmail(receipt(),"host","ws","ABC123")).toContain("message changed"); expect(mocks.send).not.toHaveBeenCalled();
  });
});

describe("the close receipt's export attachment", () => {
  it.each([
    ["Product office hours", "askone-ABC123-product-office-hours.csv"],
    ["Café d’été", "askone-ABC123-cafe-d-ete.csv"],
    ["中文🚀", "askone-ABC123.csv"],
  ])("names %j from the receipt and keeps the first row as column headers", async (name, fileName) => {
    mocks.rpc.mockResolvedValue({ data: { id: "receipt" }, error: null });
    mocks.from.mockReturnValue({ update: vi.fn().mockReturnThis(), eq: vi.fn().mockResolvedValue({ error: null }) });
    mocks.send.mockResolvedValue("provider-message");
    const snapshot = { ...receipt(), room_name: name };
    expect(await deliverCloseEmail(snapshot, "host", "ws", "ABC123")).toBe("Q&A email sent.");
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith({
      to: "host@example.com", key: "close-room/receipt", subject: `Q&A: ${name}`,
      text: "Your room is closed. The Q&A at close is attached as a CSV file.\n\nOpen your room: https://askone.example/rooms/ABC123\n\nShare the current answered Q&A with anyone, no account needed: https://askone.example/r/ABC123?view=answered",
      csv: CSV_HEADER, fileName,
    });
  });

  it("does not prepare or send an attachment to a different receipt recipient", async () => {
    expect(await deliverCloseEmail(receipt(), "other-host", "ws", "ABC123"))
      .toBe("Only the host who closed the room can retry its email.");
    expect(mocks.email).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("carries the host comment from the close receipt into the attachment", async () => {
    mocks.rpc.mockResolvedValue({ data: { id: "receipt" }, error: null });
    mocks.from.mockReturnValue({ update: vi.fn().mockReturnThis(), eq: vi.fn().mockResolvedValue({ error: null }) });
    mocks.send.mockResolvedValue("provider-message");
    const question = { body: "What next?", answer_body: "Write it down.", answered_at: "2026-09-19T10:00:00Z",
      display_name: "Guest", status: "answered", vote_count: 4, pinned: false, created_at: "2026-09-19T09:00:00Z" };
    await deliverCloseEmail({ ...receipt(), questions: [question] } as unknown as CloseReceipt, "host", "ws", "ABC123");
    expect(mocks.send.mock.calls[0][0].csv).toContain('"What next?","Write it down.","2026-09-19T10:00:00Z"');
  });
});
