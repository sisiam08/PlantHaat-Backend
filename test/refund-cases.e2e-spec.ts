import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import request from "supertest";

import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { hashPassword } from "../src/common/utils/password";
import { AppConfigService } from "../src/config/app-config.service";
import { Prisma } from "../src/generated/prisma/client";
import { LedgerService } from "../src/modules/ledger/ledger.service";
import { PaymentsService } from "../src/modules/payments/payments.service";
import { RefundCaseService } from "../src/modules/refunds/refund-case.service";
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
    const stamp = randomUUID();
    const district = await prisma.district.create({
      data: { name: `Dhaka ${stamp}`, nameBn: "�ݛ��_����_", division: "Dhaka" },
    });
    const seller = await prisma.user.create({
      data: {
        email: `seller_${stamp}@example.com`,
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
        slug: `shop-${stamp}`,
        status: "ACTIVE",
        approvedAt: new Date(),
      },
    });
    const customer = await prisma.user.create({
      data: {
        email: `customer_${stamp}@example.com`,
        name: "Customer",
        passwordHash: await hashPassword("Customer1!"),
        role: "CUSTOMER",
        emailVerifiedAt: new Date(),
      },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: `PH-${stamp}`,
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
        shopOrderNumber: `PH-${stamp}-1`,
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
    const category = await prisma.category.create({
      data: { name: "Refund Plants", slug: `refund-plants-${stamp}`, isActive: true },
    });
    const product = await prisma.product.create({
      data: {
        shopId: shop.id,
        categoryId: category.id,
        name: "Refund Plant",
        slug: `refund-plant-${stamp}`,
        description: "Test",
        status: "ACTIVE",
        publishedAt: new Date(),
        minPrice: "1000.00",
        maxPrice: "1000.00",
        inStock: true,
      },
    });
    const variant = await prisma.productVariant.create({
      data: { productId: product.id, name: "Standard", price: "1000.00", stockQty: 5 },
    });
    const orderItem = await prisma.orderItem.create({
      data: {
        shopOrderId: shopOrder.id,
        productId: product.id,
        variantId: variant.id,
        productName: product.name,
        variantName: variant.name,
        unitPrice: "1000.00",
        quantity: 1,
        lineTotal: "1000.00",
        commissionRate: "5.00",
        commissionAmount: "50.00",
      },
    });
    const refund = await prisma.refund.create({
      data: {
        shopOrderId: shopOrder.id,
        orderItemId: orderItem.id,
        amount: "1000.00",
        reason: "Customer return",
        requestedById: customer.id,
      },
    });
    return { refund, shopOrder, orderItem };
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
    expect(Number(confirmed.body.data.deliveryKeptForSeller)).toBe(0);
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
    expect(Number(paid.body.data.sellerDueAmount)).toBe(1000);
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

  it("serializes a legacy process call against legacy adoption", async () => {
    const admin = await adminAgent();
    const { refund } = await seedRefund();
    const [processed, listed] = await Promise.all([
      admin
        .post(`${API}/admin/refunds/${refund.id}/process`)
        .set("Origin", ORIGIN)
        .send({ method: "BKASH", reference: `LEGACY-RACE-${refund.id}` }),
      admin.get(`${API}/admin/refund-cases?tab=call`),
    ]);
    expect(listed.status).toBe(200);
    expect([200, 409]).toContain(processed.status);
    const stored = await prisma.refund.findUniqueOrThrow({ where: { id: refund.id } });
    const cases = await prisma.refundCase.findMany({
      where: { shopOrderId: refund.shopOrderId },
    });
    if (processed.status === 200) {
      expect(stored.status).toBe("PROCESSED");
      expect(cases.length).toBeLessThanOrEqual(1);
      if (cases.length === 1) {
        expect(cases[0]).toMatchObject({
          refundId: refund.id,
          orderItemId: refund.orderItemId,
          status: "PAID",
        });
      }
      expect(
        await prisma.ledgerEntry.count({ where: { refundId: refund.id } }),
      ).toBeGreaterThan(0);
    } else {
      expect(processed.body.error.code).toBe("REFUND_CASE_MANAGED");
      expect(stored.status).toBe("REQUESTED");
      expect(cases).toHaveLength(1);
    }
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

  it("posts and increments an adopted obligation payout once under concurrent Mark paid", async () => {
    const admin = await adminAgent();
    const { shopOrder } = await seedRefund();
    await prisma.refund.deleteMany({ where: { shopOrderId: shopOrder.id } });
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: shopOrder.orderId },
    });
    const intent = await prisma.paymentIntent.create({
      data: {
        orderId: order.id,
        amountDue: order.grandTotal,
        providerSnapshot: {},
        expiresAt: new Date(Date.now() + 3_600_000),
        status: "PAID",
        paidAt: new Date(),
        allocations: {
          create: { shopOrderId: shopOrder.id, amount: order.grandTotal },
        },
      },
    });
    await prisma.refundObligation.create({
      data: {
        intentId: intent.id,
        shopOrderId: shopOrder.id,
        amount: order.grandTotal,
        status: "REFUND_REQUIRED",
        reason: "Test obligation",
        idempotencyKey: `test_obligation:${shopOrder.id}`,
      },
    });
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    const id = list.body.data[0].id as string;
    await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Called" })
      .expect(200);
    const confirmed = await admin
      .post(`${API}/admin/refund-cases/${id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "CUSTOMER", note: "Customer confirmed" })
      .expect(200);
    const expectedRefund = confirmed.body.data.customerRefund as string;
    const [tokenA, tokenB] = await Promise.all([
      payReauth(admin, id),
      payReauth(admin, id),
    ]);
    const [first, second] = await Promise.all([
      admin
        .post(`${API}/admin/refund-cases/${id}/pay`)
        .set("Origin", ORIGIN)
        .send({ trxId: "OBLIGATION-A", reauthToken: tokenA }),
      admin
        .post(`${API}/admin/refund-cases/${id}/pay`)
        .set("Origin", ORIGIN)
        .send({ trxId: "OBLIGATION-B", reauthToken: tokenB }),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    const stored = await prisma.paymentIntent.findUniqueOrThrow({
      where: { id: intent.id },
    });
    expect(stored.refundedAmount.toFixed(2)).toBe(Number(expectedRefund).toFixed(2));
    expect(
      await prisma.ledgerEntry.count({ where: { batchId: `refund_case:${id}:paid` } }),
    ).toBeGreaterThan(0);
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
    await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Customer confirmed the refusal" })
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

  it("does not let a complaint decision pay beside an existing workbench case", async () => {
    const admin = await adminAgent();
    const { shopOrder } = await seedRefund();
    await prisma.refund.deleteMany({ where: { shopOrderId: shopOrder.id } });
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: shopOrder.orderId },
      include: { customer: { select: { email: true } } },
    });
    const customer = request.agent(server);
    await customer
      .post(`${API}/auth/login`)
      .send({ email: order.customer.email, password: "Customer1!" })
      .expect(200);
    const requested = await customer
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({
        shopOrderId: shopOrder.id,
        reasonCode: "DAMAGED",
        reasonText: "The plant arrived broken.",
      })
      .expect(201);
    const id = requested.body.data.id as string;
    await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Called" })
      .expect(200);
    await admin
      .post(`${API}/admin/refund-cases/${id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "CUSTOMER", note: "Customer reason" })
      .expect(200);
    const complaint = await customer
      .post(`${API}/complaints`)
      .set("Origin", ORIGIN)
      .send({
        shopOrderId: shopOrder.id,
        type: "DAMAGED_PLANT",
        description: "The plant arrived damaged in the box",
        attachments: ["/uploads/disputes/evidence.webp"],
      })
      .expect(201);
    const token = await payReauth(admin, id);
    const [paid, decided] = await Promise.all([
      admin
        .post(`${API}/admin/refund-cases/${id}/pay`)
        .set("Origin", ORIGIN)
        .send({ trxId: "CONCURRENT-COMPLAINT", reauthToken: token }),
      admin
        .post(`${API}/admin/complaints/${complaint.body.data.id}/decision`)
        .set("Origin", ORIGIN)
        .send({ decision: "REFUND_FULL", reason: "Complaint race" }),
    ]);
    expect(paid.status).toBe(200);
    expect(decided.status).toBe(409);
    expect(decided.body.error.code).toBe("REFUND_CASE_MANAGED");
    expect(
      await prisma.ledgerEntry.count({ where: { batchId: `refund_case:${id}:paid` } }),
    ).toBe(3);
    expect(
      await prisma.refund.count({ where: { shopOrderId: shopOrder.id, complaintId: complaint.body.data.id } }),
    ).toBe(0);
  });

  it("does not let a call-log race overwrite a reject", async () => {
    const admin = await adminAgent();
    await seedRefund();
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    const id = list.body.data[0].id as string;
    const [call, reject] = await Promise.all([
      admin
        .post(`${API}/admin/refund-cases/${id}/calls`)
        .set("Origin", ORIGIN)
        .send({ outcome: "CONFIRMED", note: "Racing call" }),
      admin
        .post(`${API}/admin/refund-cases/${id}/reject`)
        .set("Origin", ORIGIN)
        .send({ reason: "Racing rejection" }),
    ]);
    expect([200, 409]).toContain(call.status);
    expect([200, 409]).toContain(reject.status);
    const row = await prisma.refundCase.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("REJECTED");
  });

  it("does not let a call log race overwrite a payment", async () => {
    const admin = await adminAgent();
    await seedRefund();
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    const id = list.body.data[0].id as string;
    await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Called" })
      .expect(200);
    await admin
      .post(`${API}/admin/refund-cases/${id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "CUSTOMER", note: "Customer confirmed" })
      .expect(200);
    const token = await payReauth(admin, id);
    const [call, paid] = await Promise.all([
      admin
        .post(`${API}/admin/refund-cases/${id}/calls`)
        .set("Origin", ORIGIN)
        .send({ outcome: "NO_ANSWER", note: "Late call-log race" }),
      admin
        .post(`${API}/admin/refund-cases/${id}/pay`)
        .set("Origin", ORIGIN)
        .send({ trxId: `PAY-CALL-${id}`, reauthToken: token }),
    ]);
    expect(paid.status).toBe(200);
    expect([200, 409]).toContain(call.status);
    const row = await prisma.refundCase.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("PAID");
    expect(row.paidTrxId).toBe(`PAY-CALL-${id}`);
    expect(
      await prisma.ledgerEntry.count({ where: { batchId: `refund_case:${id}:paid` } }),
    ).toBe(3);
  });

  it("does not let confirm and reject both win", async () => {
    const admin = await adminAgent();
    await seedRefund();
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    const id = list.body.data[0].id as string;
    await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Called" })
      .expect(200);
    const [confirm, reject] = await Promise.all([
      admin
        .post(`${API}/admin/refund-cases/${id}/confirm`)
        .set("Origin", ORIGIN)
        .send({ cause: "CUSTOMER", note: "Confirm race" }),
      admin
        .post(`${API}/admin/refund-cases/${id}/reject`)
        .set("Origin", ORIGIN)
        .send({ reason: "Reject race" }),
    ]);
    expect([confirm.status, reject.status].filter((status) => status === 200)).toHaveLength(1);
    const row = await prisma.refundCase.findUniqueOrThrow({ where: { id } });
    expect(["PAYABLE", "REJECTED"]).toContain(row.status);
  });

  it("creates one customer case under parallel requests and rejects a stale second idempotency key", async () => {
    const { shopOrder } = await seedRefund();
    await prisma.refund.deleteMany({ where: { shopOrderId: shopOrder.id } });
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: shopOrder.orderId },
      include: { customer: { select: { email: true } } },
    });
    const customer = request.agent(server);
    await customer
      .post(`${API}/auth/login`)
      .send({ email: order.customer.email, password: "Customer1!" })
      .expect(200);
    const key = randomUUID();
    const payload = {
      shopOrderId: shopOrder.id,
      reasonCode: "DAMAGED",
      reasonText: "The plant arrived broken.",
    };
    const [first, second] = await Promise.all([
      customer
        .post(`${API}/refunds/cases`)
        .set("Origin", ORIGIN)
        .set("Idempotency-Key", key)
        .send(payload),
      customer
        .post(`${API}/refunds/cases`)
        .set("Origin", ORIGIN)
        .set("Idempotency-Key", key)
        .send(payload),
    ]);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(first.body.data.id).toBe(second.body.data.id);
    expect(
      await prisma.refundCase.count({
        where: {
          shopOrderId: shopOrder.id,
          status: { in: ["REQUESTED", "CALL_PENDING", "CONFIRMED", "PAYABLE"] },
        },
      }),
    ).toBe(1);
    const third = await customer
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send(payload);
    expect(third.status).toBe(201);
    expect(third.body.data.id).toBe(first.body.data.id);
  });

  it("keeps one case when a customer request races a courier-failed obligation", async () => {
    const { shopOrder } = await seedRefund();
    await prisma.refund.deleteMany({ where: { shopOrderId: shopOrder.id } });
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: shopOrder.orderId },
      include: { customer: { select: { email: true } } },
    });
    const intent = await prisma.paymentIntent.create({
      data: {
        orderId: order.id,
        amountDue: order.grandTotal,
        providerSnapshot: {},
        expiresAt: new Date(Date.now() + 3_600_000),
        status: "PAID",
        paidAt: new Date(),
        allocations: {
          create: { shopOrderId: shopOrder.id, amount: order.grandTotal },
        },
      },
    });
    const customer = request.agent(server);
    await customer
      .post(`${API}/auth/login`)
      .send({ email: order.customer.email, password: "Customer1!" })
      .expect(200);
    const payments = app.get(PaymentsService);
    const [requested] = await Promise.all([
      customer
        .post(`${API}/refunds/cases`)
        .set("Origin", ORIGIN)
        .set("Idempotency-Key", randomUUID())
        .send({
          shopOrderId: shopOrder.id,
          reasonCode: "NOT_RECEIVED",
          reasonText: "The parcel was not delivered.",
        })
        .expect(201),
      prisma.$transaction((tx) =>
        payments.createCourierCancellationRefund(
          tx,
          shopOrder.id,
          "Courier failed the parcel",
        ),
      ),
    ]);
    expect(requested.body.data.id).toBeTruthy();
    expect(
      await prisma.refundCase.count({
        where: {
          shopOrderId: shopOrder.id,
          status: { in: ["REQUESTED", "CALL_PENDING", "CONFIRMED", "PAYABLE"] },
        },
      }),
    ).toBe(1);
    expect(await prisma.paymentIntent.findUniqueOrThrow({ where: { id: intent.id } })).toBeTruthy();
  });

  it("lets a customer request a refund, hides the amount until confirmation, and creates one courier claim", async () => {
    const admin = await adminAgent();
    const { shopOrder } = await seedRefund();
    await prisma.refund.deleteMany({ where: { shopOrderId: shopOrder.id } });
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: shopOrder.orderId },
      include: { customer: { select: { email: true } } },
    });
    const second = await prisma.shopOrder.create({
      data: {
        shopOrderNumber: `${shopOrder.shopOrderNumber}-2`,
        orderId: order.id,
        shopId: shopOrder.shopId,
        status: "FAILED_DELIVERY",
        subtotal: "1000.00",
        deliveryCharge: "60.00",
        total: "1060.00",
        commissionAmount: "50.00",
        sellerNetAmount: "950.00",
        pickedUpAt: new Date(),
        pickedUpSource: "COURIER_VERIFIED",
      },
    });
    const customer = request.agent(server);
    await customer
      .post(`${API}/auth/login`)
      .send({ email: order.customer.email, password: "Customer1!" })
      .expect(200);

    const before = await customer.get(`${API}/orders/${order.id}`).expect(200);
    const firstEligibility = before.body.data.shopOrders.find(
      (row: { id: string }) => row.id === shopOrder.id,
    ).refundEligibility;
    expect(firstEligibility.canRequestRefund).toBe(true);
    expect(firstEligibility.reasonCode).toBe("ELIGIBLE");
    expect(firstEligibility.deadline).toBeTruthy();

    const requestKey = randomUUID();
    const requested = await customer
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", requestKey)
      .send({
        shopOrderId: shopOrder.id,
        reasonCode: "DAMAGED",
        reasonText: "The plant arrived broken.",
      })
      .expect(201);
    expect(requested.body.data.status).toBe("CALL_PENDING");
    expect(requested.body.data.amountConfirmed).toBe(false);
    expect(requested.body.data.customerRefund).toBeNull();
    const caseId = requested.body.data.id as string;
    const after = await customer.get(`${API}/orders/${order.id}`).expect(200);
    const afterEligibility = after.body.data.shopOrders.find(
      (row: { id: string }) => row.id === shopOrder.id,
    ).refundEligibility;
    expect(afterEligibility.canRequestRefund).toBe(false);
    expect(afterEligibility.reasonCode).toBe("REFUND_ALREADY_REQUESTED");

    const list = await customer
      .get(`${API}/refunds/cases?orderId=${order.id}`)
      .expect(200);
    expect(list.body.data).toHaveLength(1);
    const duplicate = await customer
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", requestKey)
      .send({
        shopOrderId: shopOrder.id,
        reasonCode: "DAMAGED",
        reasonText: "Again",
      })
      .expect(201);
    expect(duplicate.body.data).toEqual(requested.body.data);

    await admin
      .post(`${API}/admin/refund-cases/${caseId}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Courier damaged the parcel" })
      .expect(200);
    const confirmed = await admin
      .post(`${API}/admin/refund-cases/${caseId}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "COURIER", note: "Courier damaged the parcel" })
      .expect(200);
    expect(confirmed.body.data.claimEligible).toBe(true);
    const visible = await customer.get(`${API}/refunds/cases/${caseId}`).expect(200);
    expect(visible.body.data.amountConfirmed).toBe(true);
    expect(Number(visible.body.data.customerRefund)).toBe(1000);
    expect(visible.body.data.customerReason).toEqual({
      code: "DAMAGED",
      text: "The plant arrived broken.",
    });
    expect(visible.body.data).not.toHaveProperty("reasonCode");
    expect(visible.body.data).not.toHaveProperty("reasonText");
    expect(visible.body.data).not.toHaveProperty("sellerDueAmount");
    expect(visible.body.data).not.toHaveProperty("feeReversal");
    expect(visible.body.data).not.toHaveProperty("returnLossInfo");
    expect(JSON.stringify(visible.body.data)).not.toMatch(
      /COD_REFUND_|ADVANCE_REFUND_AFTER_RELEASE|sellerDue|feeReversal|returnLoss|claimEligible|confirmationNote/i,
    );

    const claims = await prisma.courierClaim.findMany({
      where: { refundCaseId: caseId },
    });
    expect(claims).toHaveLength(1);
    const packet = await admin
      .get(`${API}/admin/courier/claims/${claims[0].id}/packet`)
      .expect(200);
    expect(packet.body.data.emailText).toContain(order.orderNumber);
    expect(JSON.stringify(packet.body.data)).not.toContain("secret");
    const shop = await prisma.shop.findUniqueOrThrow({
      where: { id: shopOrder.shopId },
      include: {
        sellerProfile: { include: { user: { select: { email: true } } } },
      },
    });
    const sellerAgent = request.agent(server);
    await sellerAgent
      .post(`${API}/auth/login`)
      .send({ email: shop.sellerProfile.user.email, password: "SellerPass1!" })
      .expect(200);
    const sellerClaims = await sellerAgent
      .get(`${API}/seller/courier/claims`)
      .expect(200);
    expect(sellerClaims.body.data).toHaveLength(1);
    expect(sellerClaims.body.data[0].adminNote).toBeUndefined();

    const secondCase = await prisma.refundCase.create({
      data: {
        shopOrderId: second.id,
        source: "ADMIN",
        status: "CALL_PENDING",
        cause: "UNCLASSIFIED",
        stage: "PICKED_NOT_DELIVERED",
        reasonCode: "CUSTOMER_RETURN",
        reasonText: "Customer refused the COD parcel.",
        callDueBy: new Date(),
      },
    });
    await admin
      .post(`${API}/admin/refund-cases/${secondCase.id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED" })
      .expect(200);
    await admin
      .post(`${API}/admin/refund-cases/${secondCase.id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "CUSTOMER", note: "Customer confirmed" })
      .expect(200);
    const secondVisible = await customer
      .get(`${API}/refunds/cases/${secondCase.id}`)
      .expect(200);
    expect(secondVisible.body.data).not.toHaveProperty("reasonCode");
    expect(secondVisible.body.data).not.toHaveProperty("reasonText");
    expect(secondVisible.body.data).not.toHaveProperty("sellerDueAmount");
    expect(JSON.stringify(secondVisible.body.data)).not.toMatch(
      /COD_REFUND_|ADVANCE_REFUND_AFTER_RELEASE|sellerDue|feeReversal|returnLoss|claimEligible|confirmationNote/i,
    );
    const risk = await prisma.phoneRiskProfile.findFirst({
      where: { note: { contains: "COD_REFUND_CUSTOMER" } },
    });
    expect(risk?.note).toContain("COD_REFUND_CUSTOMER");
    expect(risk?.status).toBe("OK");
    expect(
      await prisma.courierClaim.count({ where: { shopOrderId: second.id } }),
    ).toBe(0);
  });

  it("keeps seller-cause advance internals out of the customer response", async () => {
    const admin = await adminAgent();
    const { shopOrder } = await seedRefund();
    await prisma.refund.deleteMany({ where: { shopOrderId: shopOrder.id } });
    await prisma.order.update({
      where: { id: shopOrder.orderId },
      data: { paymentMethod: "ADVANCE" },
    });
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: shopOrder.orderId },
      include: { customer: { select: { email: true } } },
    });
    const customer = request.agent(server);
    await customer
      .post(`${API}/auth/login`)
      .send({ email: order.customer.email, password: "Customer1!" })
      .expect(200);
    const requested = await customer
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({
        shopOrderId: shopOrder.id,
        reasonCode: "WRONG_ITEM",
        reasonText: "The delivered plant was the wrong variety.",
      })
      .expect(201);
    const id = requested.body.data.id as string;
    await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Customer confirmed" })
      .expect(200);
    await admin
      .post(`${API}/admin/refund-cases/${id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "SELLER", note: "Seller shipped the wrong plant" })
      .expect(200);
    const visible = await customer.get(`${API}/refunds/cases/${id}`).expect(200);
    expect(visible.body.data).not.toHaveProperty("reasonCode");
    expect(visible.body.data).not.toHaveProperty("reasonText");
    expect(visible.body.data).not.toHaveProperty("sellerDueAmount");
    expect(JSON.stringify(visible.body.data)).not.toMatch(
      /ADVANCE_REFUND_AFTER_RELEASE|COD_REFUND_|sellerDue|feeReversal|returnLoss|claimEligible|confirmationNote/i,
    );
  });

  it("keeps released-advance internals out of the customer response after confirmation", async () => {
    const admin = await adminAgent();
    const { shopOrder } = await seedRefund();
    await prisma.refund.deleteMany({ where: { shopOrderId: shopOrder.id } });
    await prisma.order.update({
      where: { id: shopOrder.orderId },
      data: { paymentMethod: "ADVANCE" },
    });
    const shop = await prisma.shop.findUniqueOrThrow({
      where: { id: shopOrder.shopId },
      select: { sellerProfileId: true },
    });
    const ledger = app.get(LedgerService);
    const net = new Prisma.Decimal(shopOrder.sellerNetAmount);
    await ledger.postBatch(prisma, `seed_release:${shopOrder.id}`, [
      {
        account: "SELLER_PENDING",
        amount: net.negated(),
        type: "SELLER_RELEASE",
        sellerProfileId: shop.sellerProfileId,
        shopOrderId: shopOrder.id,
      },
      {
        account: "SELLER_AVAILABLE",
        amount: net,
        type: "SELLER_RELEASE",
        sellerProfileId: shop.sellerProfileId,
        shopOrderId: shopOrder.id,
      },
    ]);
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: shopOrder.orderId },
      include: { customer: { select: { email: true } } },
    });
    const customer = request.agent(server);
    await customer
      .post(`${API}/auth/login`)
      .send({ email: order.customer.email, password: "Customer1!" })
      .expect(200);
    const requested = await customer
      .post(`${API}/refunds/cases`)
      .set("Origin", ORIGIN)
      .set("Idempotency-Key", randomUUID())
      .send({
        shopOrderId: shopOrder.id,
        reasonCode: "WRONG_ITEM",
        reasonText: "The delivered plant was the wrong variety.",
      })
      .expect(201);
    const id = requested.body.data.id as string;
    await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Customer confirmed" })
      .expect(200);
    const confirmed = await admin
      .post(`${API}/admin/refund-cases/${id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "CUSTOMER", note: "Customer confirmed the wrong plant" })
      .expect(200);
    expect(Number(confirmed.body.data.sellerCreditAdjustment)).toBeLessThan(0);
    const visible = await customer.get(`${API}/refunds/cases/${id}`).expect(200);
    expect(visible.body.data.status).toBe("PAYABLE");
    expect(visible.body.data).not.toHaveProperty("reasonCode");
    expect(visible.body.data).not.toHaveProperty("reasonText");
    expect(visible.body.data).not.toHaveProperty("sellerDueAmount");
    expect(visible.body.data).not.toHaveProperty("sellerCreditAdjustment");
    expect(JSON.stringify(visible.body.data)).not.toMatch(
      /ADVANCE_REFUND_AFTER_RELEASE|COD_REFUND_|sellerDue|feeReversal|returnLoss|claimEligible|confirmationNote/i,
    );
  });

  it("opens a courier claim for the full order value, not only the customer refund", async () => {
    const admin = await adminAgent();
    const { shopOrder } = await seedRefund();
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    const id = list.body.data[0].id as string;
    await admin
      .post(`${API}/admin/refund-cases/${id}/calls`)
      .set("Origin", ORIGIN)
      .send({ outcome: "CONFIRMED", note: "Called" })
      .expect(200);
    await admin
      .post(`${API}/admin/refund-cases/${id}/confirm`)
      .set("Origin", ORIGIN)
      .send({ cause: "COURIER", note: "Courier lost the parcel" })
      .expect(200);
    const claim = await prisma.courierClaim.findFirstOrThrow({
      where: { shopOrderId: shopOrder.id },
    });
    expect(claim.claimedAmount.toFixed(2)).toBe("1060.00");
  });

  it("cancels a case that is only awaiting a call and resolves its deadline issue", async () => {
    const admin = await adminAgent();
    const { shopOrder } = await seedRefund();
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    const id = list.body.data[0].id as string;
    await prisma.courierIssue.create({
      data: {
        shopOrderId: shopOrder.id,
        type: "REFUND_CALL_OVERDUE",
        dedupeKey: `refund_case:${id}:REFUND_CALL_OVERDUE`,
      },
    });
    const cancelled = await admin
      .post(`${API}/admin/refund-cases/${id}/cancel`)
      .set("Origin", ORIGIN)
      .send({ reason: "Customer withdrew the request" })
      .expect(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");
    expect(cancelled.body.data.cancelReason).toBe("Customer withdrew the request");
    const issue = await prisma.courierIssue.findUniqueOrThrow({
      where: { dedupeKey: `refund_case:${id}:REFUND_CALL_OVERDUE` },
    });
    expect(issue.status).toBe("RESOLVED");
  });

  it("persists one durable overdue issue and reminder marker across scheduler runs", async () => {
    const admin = await adminAgent();
    await seedRefund();
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    const id = list.body.data[0].id as string;
    await prisma.refundCase.update({
      where: { id },
      data: {
        callDueBy: new Date(Date.now() - 60_000),
        callReminderSentAt: null,
        callOverdueAlertedAt: null,
      },
    });
    const service = app.get(RefundCaseService);
    await service.alertDeadlines();
    await service.alertDeadlines();
    expect(
      await prisma.courierIssue.count({
        where: {
          dedupeKey: `refund_case:${id}:REFUND_CALL_OVERDUE`,
        },
      }),
    ).toBe(1);
    const row = await prisma.refundCase.findUniqueOrThrow({ where: { id } });
    expect(row.callReminderSentAt).not.toBeNull();
    expect(row.callOverdueAlertedAt).not.toBeNull();
  });

  it("blocks duplicate transaction IDs unless an admin overrides with a note", async () => {
    const admin = await adminAgent();
    const first = await seedRefund();
    const second = await seedRefund();
    const list = await admin.get(`${API}/admin/refund-cases?tab=call`).expect(200);
    const firstCase = list.body.data.find(
      (row: { shopOrderId: string }) => row.shopOrderId === first.shopOrder.id,
    );
    const secondCase = list.body.data.find(
      (row: { shopOrderId: string }) => row.shopOrderId === second.shopOrder.id,
    );
    for (const item of [firstCase, secondCase]) {
      await admin
        .post(`${API}/admin/refund-cases/${item.id}/calls`)
        .set("Origin", ORIGIN)
        .send({ outcome: "CONFIRMED", note: "Called" })
        .expect(200);
      await admin
        .post(`${API}/admin/refund-cases/${item.id}/confirm`)
        .set("Origin", ORIGIN)
        .send({ cause: "CUSTOMER", note: "Customer confirmed" })
        .expect(200);
    }
    const firstToken = await payReauth(admin, firstCase.id);
    await admin
      .post(`${API}/admin/refund-cases/${firstCase.id}/pay`)
      .set("Origin", ORIGIN)
      .send({ trxId: "DUPLICATE-TRX", reauthToken: firstToken })
      .expect(200);
    const secondToken = await payReauth(admin, secondCase.id);
    const duplicate = await admin
      .post(`${API}/admin/refund-cases/${secondCase.id}/pay`)
      .set("Origin", ORIGIN)
      .send({ trxId: "DUPLICATE-TRX", reauthToken: secondToken })
      .expect(409);
    expect(duplicate.body.error.code).toBe("REFUND_INVALID_STATUS");
    const noNoteToken = await payReauth(admin, secondCase.id);
    await admin
      .post(`${API}/admin/refund-cases/${secondCase.id}/pay`)
      .set("Origin", ORIGIN)
      .send({ trxId: "DUPLICATE-TRX", trxIdOverride: true, reauthToken: noNoteToken })
      .expect(400);
    const overrideToken = await payReauth(admin, secondCase.id);
    const overridden = await admin
      .post(`${API}/admin/refund-cases/${secondCase.id}/pay`)
      .set("Origin", ORIGIN)
      .send({
        trxId: "DUPLICATE-TRX",
        trxIdOverride: true,
        note: "Bank reused the transaction reference",
        reauthToken: overrideToken,
      })
      .expect(200);
    expect(overridden.body.data.status).toBe("PAID");
  });

  it("stores a canonical holiday date under UTC and Asia/Dhaka database sessions", async () => {
    for (const zone of ["UTC", "Asia/Dhaka"]) {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL TIME ZONE '${zone}'`);
        const row = await tx.holiday.create({
          data: {
            date: new Date("2026-12-18T00:00:00.000Z"),
            name: `TZ ${zone}`,
          },
        });
        expect(row.date.toISOString().slice(0, 10)).toBe("2026-12-18");
        await tx.holiday.delete({ where: { id: row.id } });
      });
    }
  });

  it("manages holidays and previews CSV imports", async () => {
    const admin = await adminAgent();
    const created = await admin
      .post(`${API}/admin/calendar/holidays`)
      .set("Origin", ORIGIN)
      .send({ date: "2026-12-16", name: "Victory Day" })
      .expect(201);
    expect(created.body.data.name).toBe("Victory Day");
    await admin
      .post(`${API}/admin/calendar/holidays`)
      .set("Origin", ORIGIN)
      .send({ date: "2026-12-15", name: "   " })
      .expect(400);
    expect(new Date(created.body.data.date).toISOString().slice(0, 10)).toBe("2026-12-16");
    const settings = await admin.get(`${API}/admin/calendar/settings`).expect(200);
    expect(settings.body.data.weeklyOffDays).toEqual([5, 6]);
    expect(settings.body.data.holidays).toHaveLength(1);
    expect(
      new Date(settings.body.data.holidays[0].date).toISOString().slice(0, 10),
    ).toBe("2026-12-16");

    const preview = await admin
      .post(`${API}/admin/calendar/holidays/import/preview`)
      .set("Origin", ORIGIN)
      .send({
        csv: 'date,name,note\n2026-12-17,"Test, Holiday","Note, with comma"\n2026-02-31,Bad,',
      })
      .expect(201);
    expect(preview.body.data.rows).toHaveLength(1);
    expect(preview.body.data.rows[0].name).toBe("Test, Holiday");
    expect(preview.body.data.rows[0].note).toBe("Note, with comma");
    expect(preview.body.data.errors).toHaveLength(1);

    const imported = await admin
      .post(`${API}/admin/calendar/holidays/import`)
      .set("Origin", ORIGIN)
      .send({ csv: "date,name,note\n2026-12-17,Test," })
      .expect(201);
    expect(imported.body.data.imported).toBe(1);
    const afterImport = await admin.get(`${API}/admin/calendar/settings`).expect(200);
    const importedHoliday = afterImport.body.data.holidays.find(
      (row: { name: string }) => row.name === "Test",
    );
    expect(importedHoliday).toBeTruthy();
    expect(new Date(importedHoliday.date).toISOString().slice(0, 10)).toBe(
      "2026-12-17",
    );

    await admin
      .delete(`${API}/admin/calendar/holidays/${importedHoliday.id}`)
      .set("Origin", ORIGIN)
      .expect(200);
    await admin
      .delete(`${API}/admin/calendar/holidays/${created.body.data.id}`)
      .set("Origin", ORIGIN)
      .expect(200);
    const after = await admin.get(`${API}/admin/calendar/settings`).expect(200);
    expect(after.body.data.holidays).toHaveLength(0);
  });
});

