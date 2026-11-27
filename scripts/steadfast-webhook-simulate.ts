import { createHmac, randomUUID } from "node:crypto";

/**
 * Sends a correctly signed sample Steadfast webhook to a local/test server.
 * Usage: tsx scripts/steadfast-webhook-simulate.ts <url> <token> [invoice]
 * Never prints the token.
 */
const [url, token, invoice = "PH-SAMPLE-1"] = process.argv.slice(2);
if (!url || !token) {
  console.error("Usage: tsx scripts/steadfast-webhook-simulate.ts <url> <token> [invoice]");
  process.exit(1);
}
const body = {
  notification_type: "delivery_status",
  consignment_id: 123456,
  invoice,
  cod_amount: 560,
  status: "delivered",
  delivery_charge: 65,
  tracking_message: "Delivered",
  updated_at: new Date().toISOString(),
};
const raw = JSON.stringify(body);
const signature = createHmac("sha256", token).update(raw).digest("hex");
const response = await fetch(url, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    "X-Signature": signature,
    "Idempotency-Key": randomUUID(),
  },
  body: raw,
});
console.log(`webhook status=${response.status}`);
console.log(await response.text());
