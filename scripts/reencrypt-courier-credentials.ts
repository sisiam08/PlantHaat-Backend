import { config } from "dotenv";
import { resolve } from "node:path";

import { decryptAesGcm, encryptAesGcm } from "../src/common/utils/crypto";
import { createPrismaClient } from "../src/prisma/prisma-client";
import { assertDatabaseWriteAllowed } from "./lib/db-write-guard";

const envFileArg = process.argv.find((arg) => arg.startsWith("--env-file="));
const envFile = envFileArg ? envFileArg.slice("--env-file=".length) : ".env";
const testDbRequired =
  process.argv.includes("--test-db") || envFile.endsWith(".env.test");
assertDatabaseWriteAllowed({ envFile, testOnly: testDbRequired });
config({ path: resolve(envFile), override: true });
if (testDbRequired && !/test/i.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("Refusing to re-encrypt outside a test database");
}

const apply = process.argv.includes("--apply");
const currentKey = process.env.COURIER_SECRET_ENC_KEY ?? "";
const currentId = process.env.COURIER_SECRET_ENC_KEY_ID ?? "v1";
const previousRaw = process.env.COURIER_SECRET_ENC_PREVIOUS_KEYS;
if (!currentKey) throw new Error("COURIER_SECRET_ENC_KEY is required");
const keys = new Map<string, string>([[currentId, currentKey]]);
if (previousRaw) {
  for (const [id, key] of Object.entries(JSON.parse(previousRaw) as Record<string, string>)) {
    keys.set(id, key);
  }
}

const prisma = createPrismaClient();
try {
  const rows = await prisma.courierConnection.findMany({
    select: {
      id: true,
      keyId: true,
      apiKeyEnc: true,
      secretKeyEnc: true,
      webhookTokenEnc: true,
    },
  });
  let planned = 0;
  let changed = 0;
  let skipped = 0;
  for (const row of rows) {
    if (row.keyId === currentId) {
      skipped += 1;
      continue;
    }
    const key = keys.get(row.keyId ?? "");
    if (!key) {
      throw new Error(`No key available for connection ${row.id} keyId=${row.keyId}`);
    }
    planned += 1;
    if (!apply) continue;
    const encrypt = (value: string | null) =>
      value ? encryptAesGcm(decryptAesGcm(value, key), currentKey) : null;
    await prisma.courierConnection.update({
      where: { id: row.id },
      data: {
        apiKeyEnc: encrypt(row.apiKeyEnc),
        secretKeyEnc: encrypt(row.secretKeyEnc),
        webhookTokenEnc: encrypt(row.webhookTokenEnc),
        keyId: currentId,
      },
    });
    changed += 1;
  }
  console.log(
    JSON.stringify({ mode: apply ? "apply" : "dry-run", total: rows.length, planned, changed, skipped }),
  );
} finally {
  await prisma.$disconnect();
}
