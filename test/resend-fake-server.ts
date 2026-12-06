import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeResendMessage {
  authorization: string;
  body: Record<string, unknown>;
}

export interface FakeResendState {
  messages: FakeResendMessage[];
  /** Status returned for the next sends; 200 means success. */
  status: number;
  delayMs: number;
}

export interface FakeResendServer {
  url: string;
  state: FakeResendState;
  close: () => Promise<void>;
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Local stand-in for https://api.resend.com/emails; tests never reach the network. */
export async function startFakeResend(port = 0): Promise<FakeResendServer> {
  const state: FakeResendState = { messages: [], status: 200, delayMs: 0 };
  const server: Server = createServer(async (request, response) => {
    if (request.url !== "/emails" || request.method !== "POST") {
      response.writeHead(404, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: "Not found" }));
      return;
    }
    const body = await readBody(request);
    state.messages.push({
      authorization: String(request.headers.authorization ?? ""),
      body,
    });
    if (state.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    }
    response.writeHead(state.status, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify(
        state.status === 200 ? { id: `fake_${state.messages.length}` } : { message: "provider failure" },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    state,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}
