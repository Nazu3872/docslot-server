import { createApp } from "./app.js";
import { connectDB } from "./config/db.js";
import { env } from "./config/env.js";

async function main() {
  await connectDB();
  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`[server] DocSlot API listening on http://localhost:${env.port} (${env.nodeEnv})`);
    console.log(`[server] Client URL: ${env.clientUrl}`);
  });

  const shutdown = (signal: string) => {
    console.log(`\n[server] ${signal} received, shutting down…`);
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[server] failed to start:", err?.message || err);
  process.exit(1);
});
