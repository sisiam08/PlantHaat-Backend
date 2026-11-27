import { startFakeSteadfast } from "../test/steadfast-fake-server";

const port = Number(process.env.STEADFAST_FAKE_PORT ?? 5003);
const server = await startFakeSteadfast(port);
console.log(`Fake Steadfast listening on ${server.url}`);
const shutdown = async () => {
  await server.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
