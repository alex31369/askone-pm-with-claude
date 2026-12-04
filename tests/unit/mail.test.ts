import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: () => ({ RESEND_API_KEY: "re_fake_test_key", EMAIL_FROM: "qa@example.com" }) }));
import { sendMail } from "@/lib/mail";
afterEach(() => vi.unstubAllGlobals());
describe("close-room email transport (no real messages)", () => {
  it("uses a stable idempotency key and attaches the full CSV as data", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "sent-test" }), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    const mail = { to: "host@example.com", subject: "Q&A", text: "Your Q&A is attached.", csv: 'Question\r\n"<script>hello</script>"', fileName: "askone-ABC123.csv", key: "close-room/test" };
    expect(await sendMail(mail)).toBe("sent-test");
    const init = fetcher.mock.calls[0][1];
    expect(init.headers["Idempotency-Key"]).toBe("close-room/test");
    const body = JSON.parse(init.body);
    expect(body.html).toBeUndefined(); expect(body.to).toEqual(["host@example.com"]);
    expect(Buffer.from(body.attachments[0].content, "base64").toString()).toBe(mail.csv);
  });
  it("does not report a rejected delivery as sent", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("secret provider details", { status: 429 })));
    await expect(sendMail({ to: "host@example.com", subject: "Q&A", text: "", csv: "", fileName: "qa.csv", key: "test" })).rejects.toThrow("email_delivery_unconfirmed");
  });
});
