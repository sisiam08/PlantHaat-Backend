/**
 * Starts the isolated Part 3 API on :5001 using backend/.env.test.
 * Never used by the dev server. Env values stay in the process; nothing is printed.
 */
import { config } from "dotenv";
import { resolve } from "node:path";
import { register } from "tsx/esm/api";

config({ path: resolve(process.env.TEST_ENV_FILE ?? ".env.test"), override: true });
register();

process.env.PORT = "5001";
process.env.API_URL = "http://localhost:5001";
process.env.PUBLIC_API_BASE_URL = "http://127.0.0.1:5001";
process.env.REALTIME_PUBLIC_URL = "http://localhost:5001";
process.env.REALTIME_MAX_AGE_SECONDS = process.env.TEST_REALTIME_MAX_AGE ?? "900";
if (process.env.TEST_AUTH_ACCESS_TTL) {
  process.env.AUTH_TEST_ACCESS_TTL_SECONDS = process.env.TEST_AUTH_ACCESS_TTL;
}
process.env.APP_URL = "http://localhost:3002";
process.env.CORS_ORIGINS = "http://localhost:3002,http://localhost:3000";
process.env.STEADFAST_QUOTE_URL = "http://127.0.0.1:5003/pricing/quote";

await import("../dist/main.js");
