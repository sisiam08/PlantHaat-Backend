import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Server } from "node:http";
import request from "supertest";

import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { hashPassword } from "../src/common/utils/password";
import { AppConfigService } from "../src/config/app-config.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { resetDatabase } from "./cleanup";
import { clearSettings } from "./settings-test-helper";

const API = "/api/v1";
const ORIGIN = "http://localhost:3000";

describe("Refund cases and holiday calendar (e2e)", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get(AppConfigService), {
      swagger: false,
      helmet: false,
      staticFiles: false,
    });
    await app.init();
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await clearSettings(app, prisma);
  });

  afterEach(async () => {
    await clearSettings(app, prisma);
  });

  async function adminAgent() {
    const email = `admin_${Date.now()}@example.com`;
    await prisma.user.create({
      data: {
        email,
        name: "Admin",
        passwordHash: await hashPassword("AdminStr0ng1!"),
        role: "ADMIN",
        emailVerifiedAt: new Date(),
      },
    });
    const agent = request.agent(server);
    await agent.post(`${API}/auth/login`).send({ email, password: "AdminStr0ng1!" }).expect(200);
    return agent;
  }

  async function payReauth(
    admin: ReturnType<typeof request.agent>,
    id: string,
  ): Promise<string> {
    const response = await admin
      .post(`${API}/admin/settings/reauth`)
      .set("Origin", ORIGIN)
      .send({ keys: [`refund.pay:${id}`], password: "AdminStr0ng1!" })
      .expect(200);
    return response.body.data.token as string;
  }

  async function seedRefund() {
    const district = await prisma.district.create({
      data: { name: `Dhaka ${Date.now()}`, nameBn: "ঢাকা", division: "Dhaka" },
    });
    const seller = await prisma.user.create({
      data: {
        email: `seller_${Date.now()}@example.com`,
        name: "Seller",
        passwordHash: await hashPassword("SellerPass1!"),
        role: "SELLER",
        emailVerifiedAt: new Date(),
      },
    });
    const profile = await prisma.sellerProfile.create({
      data: {
        userId: seller.id,
        businessName: "Test Nursery",
        contactPhone: "01712345678",
        businessAddress: "Dhaka",
        status: "APPROVED",
      },
    });
    const shop = await prisma.shop.create({
      data: {
        sellerProfileId: profile.id,
        name: "Test Shop",
        slug: `shop-${Date.now()}`,
        status: "ACTIVE",
        approvedAt: new Date(),
      },
    });
    const customer = await prisma.user.create({
      data: {
        email: `customer_${Date.now()}@example.com`,
        name: "Customer",
        passwordHash: await hashPassword("Customer1!"),
        role: "CUSTOMER",
        emailVerifiedAt: new Date(),
      },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: `PH-${Date.now()}`,
        customerId: customer.id,
        contactName: "Customer",
        contactPhone: "01712345678",
        shippingDistrictId: district.id,
        shippingDistrictName: district.name,
        shippingArea: "Mirpur",
        shippingAddressLine: "House 1",
        paymentMethod: "COD",
        paymentStatus: "PAID",
        subtotal: "1000.00",
        deliveryTotal: "60.00",
        grandTotal: "1060.00",
      },
    });
    const shopOrder = await prisma.shopOrder.create({
      data: {
        shopOrderNumber: `PH-${Date.now()}-1`,
        orderId: order.id,
        shopId: shop.id,
        status: "DELIVERED",
        subtotal: "1000.00",
        deliveryCharge: "60.00",
        total: "1060.00",
        commissionAmount: "50.00",
        sellerNetAmount: "950.00",
        deliveredAt: new Date(),
      },
    });
    const refund = await prisma.refund.create({
      data: {
        shopOrderId: shopOrder.id,
        amount: "1000.00",
        reason: "Customer return",
        requestedById: customer.id,
      },
    });
    return { refund, shopOrder };
  }

  it("adopts a legacy refund through call, confirm, pay and audit", async () => {
    const admin = await adminAgent();
    const { refund } = await seedRefund();
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].refundId).toBe(refund.id);
    expect(list.body.data[0].shopOrder.order.contactPhone).not.toBe("01712345678");
    const id = list.body.data[0].id as string;

    await admin
      .post(`${API}/admin/refund-cases/${id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "CUSTOMER" })
      .expect(400);

    const call = await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Customer confirmed return" })
      .expect(200);
    expect(call.body.data.outcome).toBe("CONFIRMED");

    const confirmed = await admin
      .post(`${API}/admin/refund-cases/${id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "CUSTOMER", note: "Wrong plant" })
      .expect(200);
    expect(confirmed.body.data.status).toBe("PAYABLE");
    expect(Number(confirmed.body.data.customerRefund)).toBe(1000);
    expect(Number(confirmed.body.data.deliveryKeptForSeller)).toBe(60);
    expect(Number(confirmed.body.data.feeReversal)).toBe(50);

    const token = await payReauth(admin, id);
    const legacy = await admin
      .post(`${API}/admin/refunds/${refund.id}/process`)
      .set("Origin", ORIGIN)
      .send({ method: "BKASH", reference: "LEGACY" })
      .expect(409);
    expect(legacy.body.error.code).toBe("REFUND_CASE_MANAGED");

    const paid = await admin
      .post(`${API}/admin/refund-cases/${id}/pay`)
      .set("Origin", ORIGIN)
      .send({ trxId: "TRX123456", reauthToken: token })
      .expect(200);
    expect(paid.body.data.status).toBe("PAID");
    const stored = await prisma.refund.findUniqueOrThrow({ where: { id: refund.id } });
    expect(stored.status).toBe("PROCESSED");
    expect(stored.amount.toFixed(2)).toBe("1000.00");
    const ledger = await prisma.ledgerEntry.findMany({
      where: { batchId: `refund_case:${id}:paid` },
      orderBy: { amount: "asc" },
    });
    expect(
      ledger.map((row) => ({
        account: row.account,
        amount: row.amount.toFixed(2),
        type: row.type,
        reasonCode: row.reasonCode,
      })),
    ).toEqual([
      { account: "COD_DUES", amount: "-1000.00", type: "ADJUSTMENT_DEBIT", reasonCode: "COD_REFUND_CUSTOMER" },
      { account: "COD_DUES", amount: "50.00", type: "REFUND_REVERSAL", reasonCode: "REFUND_FEE_REVERSAL" },
      { account: "COD_REFUNDS_PAID", amount: "1000.00", type: "REFUND_PAID", reasonCode: "COD_REFUND_CUSTOMER" },
    ]);
    expect(ledger.find((row) => row.account === "COD_DUES")?.reasonText).toBe("Wrong plant");
    const duplicate = await admin
      .post(`${API}/admin/refund-cases/${id}/pay`)
      .set("Origin", ORIGIN)
      .send({ trxId: "TRX123456" })
      .expect(200);
    expect(duplicate.body.data.status).toBe("PAID");
    expect(
      await prisma.ledgerEntry.count({ where: { batchId: `refund_case:${id}:paid` } }),
    ).toBe(3);
  });

  it("pays once under concurrent double Mark paid", async () => {
    const admin = await adminAgent();
    await seedRefund();
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    const id = list.body.data[0].id as string;
    await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Customer confirmed return" })
      .expect(200);
    await admin
      .post(`${API}/admin/refund-cases/${id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "CUSTOMER", note: "Wrong plant" })
      .expect(200);
    const [tokenA, tokenB] = await Promise.all([
      payReauth(admin, id),
      payReauth(admin, id),
    ]);
    const [first, second] = await Promise.all([
      admin
        .post(`${API}/admin/refund-cases/${id}/pay`)
        .set("Origin", ORIGIN)
        .send({ trxId: "CONCURRENTA", reauthToken: tokenA }),
      admin
        .post(`${API}/admin/refund-cases/${id}/pay`)
        .set("Origin", ORIGIN)
        .send({ trxId: "CONCURRENTB", reauthToken: tokenB }),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(
      await prisma.ledgerEntry.count({ where: { batchId: `refund_case:${id}:paid` } }),
    ).toBe(3);
  });

  it("lets a zero-refund COD refusal close without a transaction ID", async () => {
    const admin = await adminAgent();
    const { refund } = await seedRefund();
    await prisma.shopOrder.update({
      where: { id: refund.shopOrderId },
      data: { status: "SHIPPED", pickedUpAt: new Date() },
    });
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    const id = list.body.data[0].id as string;
    await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "REJECTED", note: "Refused at door" })
      .expect(200);
    const confirmed = await admin
      .post(`${API}/admin/refund-cases/${id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "CUSTOMER", note: "Refused at door" })
      .expect(200);
    expect(Number(confirmed.body.data.customerRefund)).toBe(0);
    expect(confirmed.body.data.riskMark).toBe(true);
    const paid = await admin
      .post(`${API}/admin/refund-cases/${id}/pay`)
      .set("Origin", ORIGIN)
      .send({})
      .expect(200);
    expect(paid.body.data.status).toBe("PAID");
  });

  it("manages holidays and previews CSV imports", async () => {
    const admin = await adminAgent();
    const created = await admin
      .post(`${API}/admin/calendar/holidays`)
      .set("Origin", ORIGIN)
      .send({ date: "2026-12-16", name: "Victory Day" })
      .expect(201);
    expect(created.body.data.name).toBe("Victory Day");
    const settings = await admin.get(`${API}/admin/calendar/settings`).expect(200);
    expect(settings.body.data.weeklyOffDays).toEqual([5, 6]);
    expect(settings.body.data.holidays).toHaveLength(1);

    const preview = await admin
      .post(`${API}/admin/calendar/holidays/import/preview`)
      .set("Origin", ORIGIN)
      .send({ csv: "date,name,note\n2026-12-17,Test,\nnot-a-date,Bad," })
      .expect(201);
    expect(preview.body.data.rows).toHaveLength(1);
    expect(preview.body.data.errors).toHaveLength(1);

    await admin
      .delete(`${API}/admin/calendar/holidays/${created.body.data.id}`)
      .set("Origin", ORIGIN)
      .expect(200);
    const after = await admin.get(`${API}/admin/calendar/settings`).expect(200);
    expect(after.body.data.holidays).toHaveLength(0);
  });
});

