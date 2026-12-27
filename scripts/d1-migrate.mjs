// Applies drizzle/*.sql to the D1 database whose ID is in cloudflare.config.ts.
// Pass --local for the local database; without it, cf targets the live one.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import config from "../cloudflare.config.ts";

const PLACEHOLDER_ID = "00000000-0000-4000-8000-000000000000";
const root = fileURLToPath(new URL("..", import.meta.url));
const cf = fileURLToPath(new URL("../node_modules/cf/bin/cf", import.meta.url));
const { id } = config({ mode: "production", isPreview: false }).worker.env.DB;
const args = process.argv.slice(2);

if (!args.includes("--local") && id === PLACEHOLDER_ID) {
  console.error("Replace the placeholder D1 database ID in cloudflare.config.ts first.");
  process.exit(1);
}

const { status } = spawnSync(
  process.execPath,
  [cf, "d1", "migrations", "apply", id, "--dir", "drizzle", ...args],
  { cwd: root, stdio: "inherit" },
);
process.exit(status ?? 1);
