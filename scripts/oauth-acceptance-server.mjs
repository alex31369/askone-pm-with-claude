import "./check-test-env.mjs";
import { createServer } from "node:http";
import next from "next";

// Separate process keeps Playwright's source-transform hooks out of Next.
// IPC shutdown closes only this owned development server; no public endpoint
// or platform taskkill privilege is needed.
const port = Number(process.env.E2E_PORT ?? 3101);
const app = next({ dev: true, hostname: "localhost", port });
await app.prepare();
const server = createServer(app.getRequestHandler());
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await app.close();
  process.exit(0);
}
process.on("message", message => { if (message === "shutdown") void close(); });
process.on("disconnect", () => void close());
await new Promise((resolve, reject) => {
  server.once("error", reject); server.listen(port, "localhost", resolve);
});
process.send?.("ready");
