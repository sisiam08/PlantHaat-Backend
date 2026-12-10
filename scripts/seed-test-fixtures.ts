import { assertDatabaseWriteAllowed } from "./lib/db-write-guard";
assertDatabaseWriteAllowed({ envFile: ".env.test", testOnly: true });

import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";

import { seedTestStack } from "../prisma/seed-test-stack";
import { cleanupDashboardKit } from "./seed-dashboard-kit-cleanup";
import { seedDashboardKit } from "./seed-dashboard-kit";
import { seedDeliveryCache } from "./seed-delivery-cache-test";
import { seedDeliveryStack } from "./seed-delivery-test-stack";
import { cleanupE2eDemo } from "./seed-e2e-demo-cleanup";
import { seedE2eDemo } from "./seed-e2e-demo";

const MODES = [
  "all",
  "base",
  "browser",
  "browser-cleanup",
  "delivery",
  "delivery-cache",
  "dashboard",
  "dashboard-cleanup",
] as const;

type Mode = (typeof MODES)[number];

function parseMode(value: string | undefined): Mode {
  if (!value || value === "all") {
    return "all";
  }
  if ((MODES as readonly string[]).includes(value)) {
    return value as Mode;
  }
  throw new Error(`Unknown fixture mode "${value}". Expected one of: ${MODES.join(", ")}`);
}

async function main(): Promise<void> {
  loadEnv({ path: resolve(".env.test"), override: true });
  const mode = parseMode(process.argv[2]);

  switch (mode) {
    case "base":
      await seedTestStack();
      break;
    case "browser":
      await seedE2eDemo();
      break;
    case "browser-cleanup":
      await cleanupE2eDemo();
      break;
    case "delivery":
      await seedDeliveryStack();
      break;
    case "delivery-cache":
      await seedDeliveryCache();
      break;
    case "dashboard":
      await seedDashboardKit();
      break;
    case "dashboard-cleanup":
      await cleanupDashboardKit();
      break;
    case "all":
      await seedTestStack();
      await seedE2eDemo();
      await seedDeliveryStack();
      break;
  }

  console.log(`Test fixtures complete: ${mode}.`);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
