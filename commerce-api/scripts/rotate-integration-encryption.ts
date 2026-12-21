import { PrismaClient } from "@prisma/client";
import { loadConfig } from "../src/config.js";
import { rotateIntegrationEncryption } from "../src/integration-key-rotation.js";

const args = process.argv.slice(2);
if (args.length > 1 || args.length === 1 && args[0] !== "--apply") throw new Error("Pass no arguments to verify the rollover, or --apply to rewrite previous-key ciphertext.");
const config = loadConfig();
if (!config.INTEGRATION_ENCRYPTION_PREVIOUS_KEY) throw new Error("INTEGRATION_ENCRYPTION_PREVIOUS_KEY is required for the rollover.");
const db = new PrismaClient({ datasourceUrl: config.DATABASE_URL });
try {
  const apply = args[0] === "--apply";
  const counts = await rotateIntegrationEncryption(db, config.INTEGRATION_ENCRYPTION_KEY, config.INTEGRATION_ENCRYPTION_PREVIOUS_KEY, apply);
  console.log(JSON.stringify({ mode: apply ? "apply" : "verify", counts }, null, 2));
} catch {
  console.error("Encryption rollover failed. Keep both keys configured, investigate the unreadable data, then repeat the verification.");
  process.exitCode = 1;
} finally { await db.$disconnect(); }
