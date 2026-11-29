import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeParcel {
  consignmentId: number;
  invoice: string;
  status: string;
  returnStatus: string | null;
  codAmount: number;
  deliveryCharge: number | null;
  trackingCode: string | null;
  trackingLink: string | null;
  tracking: { consignment_id: number; tracking_type: string; text: string; created_at: string }[];
}

export interface FakePayoutLine {
  invoice: string;
  cod_amount?: number | string | null;
  delivery_charge?: number | string | null;
  [key: string]: unknown;
}

export interface FakePayout {
  payment_id: number;
  amount: number | string;
  method?: string | null;
  due_bills?: number | null;
  paid_bills?: number | null;
  charges?: number | string | null;
  total?: number | string | null;
  status_label?: string | null;
  created_at?: string | null;
  ready_at?: string | null;
  paid_at?: string | null;
  bills: FakePayoutLine[];
  [key: string]: unknown;
}

export interface FakeSteadfastState {
  balance: number;
  parcels: Map<string, FakeParcel>;
  pickups: Set<string>;
  pickupCalls: number;
  statusCalls: number;
  returns: Set<string>;
  failBooking: { status?: number; timeout?: boolean; error?: string[] } | null;
  pickupConflict: boolean;
  returnAlreadyDelivered: boolean;
  payments: Map<number, FakePayout>;
  quoteCalls: number;
  quoteDelayMs: number;
}

export interface FakeSteadfastServer {
  url: string;
  state: FakeSteadfastState;
  close: () => Promise<void>;
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function startFakeSteadfast(
  port = 0,
): Promise<FakeSteadfastServer> {
  const state: FakeSteadfastState = {
    balance: 500,
    parcels: new Map(),
    pickups: new Set(),
    pickupCalls: 0,
    statusCalls: 0,
    returns: new Set(),
    failBooking: null,
    pickupConflict: false,
    returnAlreadyDelivered: false,
    payments: new Map(),
    quoteCalls: 0,
    quoteDelayMs: 0,
  };
  let nextConsignment = 100000;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/__test/payments" && req.method === "POST") {
      const body = await readBody(req);
      const payment = body.payment as FakePayout | undefined;
      if (!payment || !Number.isInteger(Number(payment.payment_id))) {
        json(res, 400, { status: 400, message: "payment with numeric payment_id required" });
        return;
      }
      state.payments.set(Number(payment.payment_id), payment);
      json(res, 200, { status: 200 });
      return;
    }
    if (url.pathname === "/__test/clear" && req.method === "POST") {
      state.payments.clear();
      json(res, 200, { status: 200 });
      return;
    }
    if (url.pathname === "/__test/parcel/status" && req.method === "POST") {
      const body = await readBody(req);
      const invoice = asString(body.invoice);
      const parcel = state.parcels.get(invoice);
      if (!parcel) {
        json(res, 404, { status: 404, message: "Parcel not found" });
        return;
      }
      parcel.status = asString(body.status) || parcel.status;
      if (body.return_status !== undefined) {
        parcel.returnStatus = body.return_status ? asString(body.return_status) : null;
      }
      if (body.delivery_charge !== undefined) {
        parcel.deliveryCharge = Number(body.delivery_charge);
      }
      const trackingText = asString(body.tracking_text);
      if (trackingText) {
        parcel.tracking.push({
          consignment_id: parcel.consignmentId,
          tracking_type: parcel.status,
          text: trackingText,
          created_at: new Date(Date.now() + 1000).toISOString(),
        });
      }
      json(res, 200, { status: 200 });
      return;
    }
    const apiKey = String(req.headers["api-key"] ?? "");
    if (apiKey === "bad") {
      json(res, 401, { status: 401, message: "Unauthorized" });
      return;
    }
    if (apiKey === "restricted") {
      json(res, 403, { status: 403, message: "Inactive account" });
      return;
    }
    if (url.pathname === "/stats") {
      json(res, 200, {
        status: 200,
        from: "2026-11-01",
        to: "2026-11-30",
        total: { count: 12, cod_amount: 12000 },
        success_rate: 83,
        cancel_rate: 8,
        delivered: { count: 10, cod_amount: 10000, share: 83 },
        partial: { count: 1, cod_amount: 1000, share: 8 },
        cancelled: { count: 1, cod_amount: 1000, share: 8 },
        pending: { count: 0, cod_amount: 0, share: 0 },
        approval: { count: 0, cod_amount: 0, share: 0 },
      });
      return;
    }
    if (url.pathname === "/get_balance") {
      json(res, 200, { status: 200, current_balance: state.balance });
      return;
    }
    if (url.pathname === "/create_order/bulk-order/extended" && req.method === "POST") {
      const body = await readBody(req);
      const entry = (Array.isArray(body.data) ? body.data[0] : {}) as Record<string, unknown>;
      if (state.failBooking) {
        const failure = state.failBooking;
        state.failBooking = null;
        if (failure.timeout) {
          await new Promise((resolve) => setTimeout(resolve, 15_000));
        }
        if (failure.error) {
          json(res, 200, {
            status: 200,
            data: [
              {
                invoice: entry.invoice,
                consignment_id: null,
                tracking_code: null,
                tracking_link: null,
                status: "error",
                error: failure.error,
              },
            ],
          });
          return;
        }
        json(res, failure.status ?? 500, { status: failure.status ?? 500 });
        return;
      }
      const invoice = asString(entry.invoice);
      if (state.parcels.has(invoice)) {
        json(res, 200, {
          status: 200,
          data: [
            {
              invoice,
              consignment_id: null,
              tracking_code: null,
              tracking_link: null,
              status: "error",
              error: ["THIS_INVOICE_ALREADY_EXISTS"],
            },
          ],
        });
        return;
      }
      const consignmentId = nextConsignment++;
      const parcel: FakeParcel = {
        consignmentId,
        invoice,
        status: "in_review",
        returnStatus: null,
        codAmount: Number(entry.cod_amount ?? 0),
        deliveryCharge: null,
        trackingCode: `TRK${consignmentId}`,
        trackingLink: `https://steadfast.test/t/${consignmentId}`,
        tracking: [
          {
            consignment_id: consignmentId,
            tracking_type: "in_review",
            text: "Consignment created by Sender(API).",
            created_at: new Date().toISOString(),
          },
        ],
      };
      state.parcels.set(invoice, parcel);
      json(res, 200, {
        status: 200,
        message: "Consignment has been created successfully.",
        data: [
          {
            invoice,
            consignment_id: consignmentId,
            tracking_code: parcel.trackingCode,
            tracking_link: parcel.trackingLink,
            status: "success",
          },
        ],
      });
      return;
    }
    if (url.pathname === "/create_pickup_request" && req.method === "POST") {
      state.pickupCalls += 1;
      const body = await readBody(req);
      const addressId = asString(body.address_id);
      if (state.pickupConflict || state.pickups.has(addressId)) {
        json(res, 409, { status: 409, code: "PICKUP_REQUEST_EXISTS" });
        return;
      }
      state.pickups.add(addressId);
      json(res, 201, { status: 201, message: "Pickup request created" });
      return;
    }
    if (url.pathname === "/create_return_request" && req.method === "POST") {
      const body = await readBody(req);
      const invoice = asString(body.invoice) || null;
      if (state.returnAlreadyDelivered) {
        json(res, 422, { status: 422, message: "Parcel already delivered" });
        return;
      }
      const key = invoice ?? asString(body.consignment_id);
      state.returns.add(key);
      json(res, 201, { status: 201, message: "Return request created" });
      return;
    }
    if (url.pathname === "/payments" && req.method === "GET") {
      const page = Number(url.searchParams.get("page") ?? "1");
      const perPage = 10;
      const rows = [...state.payments.values()].sort(
        (a, b) => Number(b.payment_id) - Number(a.payment_id),
      );
      const start = Math.max(0, (page - 1) * perPage);
      json(res, 200, {
        status: 200,
        data: rows.slice(start, start + perPage).map(({ bills: _bills, ...row }) => row),
        meta: {
          current_page: page,
          last_page: Math.max(1, Math.ceil(rows.length / perPage)),
        },
      });
      return;
    }
    if (url.pathname.startsWith("/payments/") && req.method === "GET") {
      const id = Number(url.pathname.split("/").pop());
      const payout = state.payments.get(id);
      if (!payout) {
        json(res, 404, { status: 404, message: "Payment not found" });
        return;
      }
      const { bills, ...header } = payout;
      json(res, 200, {
        status: 200,
        data: { ...header, bills },
      });
      return;
    }
    if (url.pathname === "/pricing/quote" && req.method === "GET") {
      state.quoteCalls += 1;
      if (state.quoteDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.quoteDelayMs));
      }
      const from = Number(url.searchParams.get("from") ?? "0");
      const to = Number(url.searchParams.get("to") ?? "0");
      const weight = Number(url.searchParams.get("weight") ?? "0.5");
      const charge = 50 + Math.ceil(weight * 2) * 10 + (from === 1 && to === 1 ? 5 : 0);
      json(res, 200, {
        charge,
        base: 50,
        lane: from === 1 && to === 1 ? "inside_dhaka" : "outside_dhaka",
        available: true,
        options: { home: charge },
      });
      return;
    }
    if (url.pathname.startsWith("/status_with_return_status_by_cid/")) {
      state.statusCalls += 1;
      const cid = Number(url.pathname.split("/").pop());
      const parcel = [...state.parcels.values()].find((p) => p.consignmentId === cid);
      if (!parcel) {
        json(res, 404, { status: 404 });
        return;
      }
      json(res, 200, {
        status: parcel.status,
        return_status: parcel.returnStatus,
        delivery_charge: parcel.deliveryCharge,
        cod_amount: parcel.codAmount,
        updated_at: new Date().toISOString(),
      });
      return;
    }
    if (url.pathname.startsWith("/status_by_cid/")) {
      const cid = Number(url.pathname.split("/").pop());
      const parcel = [...state.parcels.values()].find((p) => p.consignmentId === cid);
      if (!parcel) {
        json(res, 404, { status: 404 });
        return;
      }
      json(res, 200, { status: parcel.status, updated_at: new Date().toISOString() });
      return;
    }
    if (url.pathname.startsWith("/status_by_invoice/")) {
      const invoice = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      const parcel = state.parcels.get(invoice);
      if (!parcel) {
        json(res, 404, { status: 404 });
        return;
      }
      json(res, 200, {
        status: parcel.status,
        consignment_id: parcel.consignmentId,
        updated_at: new Date().toISOString(),
      });
      return;
    }
    if (url.pathname.startsWith("/trackings_by_invoice/")) {
      const invoice = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      const parcel = state.parcels.get(invoice);
      if (!parcel) {
        json(res, 404, { status: 404 });
        return;
      }
      json(res, 200, { tracking: parcel.tracking });
      return;
    }
    json(res, 404, { status: 404, message: "Not found" });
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

export function setParcelStatus(
  state: FakeSteadfastState,
  invoice: string,
  status: string,
  options: { returnStatus?: string | null; deliveryCharge?: number } = {},
) {
  const parcel = state.parcels.get(invoice);
  if (!parcel) throw new Error(`Unknown fake parcel ${invoice}`);
  parcel.status = status;
  if (options.returnStatus !== undefined) parcel.returnStatus = options.returnStatus;
  if (options.deliveryCharge !== undefined) parcel.deliveryCharge = options.deliveryCharge;
  parcel.tracking.push({
    consignment_id: parcel.consignmentId,
    tracking_type: status,
    text: `Parcel ${status}`,
    created_at: new Date(Date.now() + 1000).toISOString(),
  });
}


function asString(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}
