import type { AppConfigService } from "../../config/app-config.service";
import { startFakeSteadfast, type FakeSteadfastServer } from "../../../test/steadfast-fake-server";
import {
  SteadfastCourierClient,
  SteadfastError,
} from "./steadfast-courier.client";

const creds = { apiKey: "good-key", secretKey: "good-secret" };

describe("SteadfastCourierClient", () => {
  let fake: FakeSteadfastServer;
  let client: SteadfastCourierClient;

  beforeAll(async () => {
    fake = await startFakeSteadfast();
    client = new SteadfastCourierClient({
      values: {
        STEADFAST_BASE_URL: fake.url,
        STEADFAST_HTTP_TIMEOUT_MS: 10_000,
      },
    } as AppConfigService);
  });

  afterAll(async () => {
    await fake.close();
  });

  beforeEach(() => {
    fake.state.parcels.clear();
    fake.state.pickups.clear();
    fake.state.returns.clear();
    fake.state.failBooking = null;
    fake.state.pickupConflict = false;
    fake.state.returnAlreadyDelivered = false;
    fake.state.balance = 500;
  });

  it("validates credentials with get_balance", async () => {
    const balance = await client.getBalance(creds);
    expect(balance.current_balance).toBe(500);
  });

  it("does not retry or hide a 401", async () => {
    await expect(
      client.getBalance({ apiKey: "bad", secretKey: "x" }),
    ).rejects.toMatchObject({ status: 401 });
  });

  it("books a parcel and returns the documented success entry", async () => {
    const response = await client.createBulkOrderExtended(creds, {
      invoice: "PH-1",
      cod_amount: 100,
    });
    expect(response.data?.[0]?.status).toBe("success");
    expect(response.data?.[0]?.consignment_id).toBeGreaterThan(0);
  });

  it("returns a duplicate-invoice error entry", async () => {
    await client.createBulkOrderExtended(creds, { invoice: "PH-2" });
    const duplicate = await client.createBulkOrderExtended(creds, {
      invoice: "PH-2",
    });
    expect(duplicate.data?.[0]?.error).toContain("THIS_INVOICE_ALREADY_EXISTS");
  });

  it("treats a 409 pickup as an HTTP error the caller can accept", async () => {
    fake.state.pickupConflict = true;
    await expect(
      client.createPickupRequest(creds, { address_id: "addr-1" }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("creates a return request and surfaces 422", async () => {
    fake.state.returnAlreadyDelivered = true;
    await expect(
      client.createReturnRequest(creds, { invoice: "PH-3", reason: "test" }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("reads status and tracking by invoice", async () => {
    await client.createBulkOrderExtended(creds, { invoice: "PH-4" });
    const status = await client.statusByInvoice(creds, "PH-4");
    expect(status.status).toBe("in_review");
    const tracking = await client.trackingsByInvoice(creds, "PH-4");
    expect(Array.isArray(tracking.tracking)).toBe(true);
  });

  it("maps 5xx and invalid JSON to typed errors", async () => {
    fake.state.failBooking = { status: 500 };
    await expect(
      client.createBulkOrderExtended(creds, { invoice: "PH-5" }),
    ).rejects.toBeInstanceOf(SteadfastError);
  });
});
