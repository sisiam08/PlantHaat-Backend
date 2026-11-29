import { randomUUID } from "node:crypto";

import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";

import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { hashPassword } from "../src/common/utils/password";
import { AppConfigService } from "../src/config/app-config.service";
import { Prisma } from "../src/generated/prisma/client";
import { PrismaService } from "../src/prisma/prisma.service";
import { LedgerService } from "../src/modules/ledger/ledger.service";
import { resetDatabase } from "./cleanup";
import { clearSettings } from "./settings-test-helper";

const d = (value: string | number) => new Prisma.Decimal(value);

describe("Refund case ledger effects (real DB)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get(AppConfigService), {
      swagger: false,
      helmet: false,
      staticFiles: false,
    });
    await app.init();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await clearSettings(app, prisma);
  });

  async function orderFixture(input: {
    method: "ADVANCE" | "COD";
    status: "PENDING" | "SHIPPED" | "DELIVERED";
    product?: string;
    delivery?: string;
    fee?: string;
  }) {
    const suffix = randomUUID();
    const district = await prisma.district.create({
      data: { name: `Refund ledger ${suffix}`, nameBn: "x", division: "Dhaka" },
    });
    const seller = await prisma.user.create({
      data: {
        email: `ledger_seller_${suffix}@example.com`,
        name: "Seller",
        passwordHash: await hashPassword("SellerPass1!"),
        role: "SELLER",
        emailVerifiedAt: new Date(),
      },
    });
    const profile = await prisma.sellerProfile.create({
      data: {
        userId: seller.id,
        businessName: `Ledger shop ${suffix}`,
        contactPhone: "01712345678",
        businessAddress: "Dhaka",
        status: "APPROVED",
      },
    });
    const shop = await prisma.shop.create({
      data: {
        sellerProfileId: profile.id,
        name: `Ledger shop ${suffix}`,
        slug: `ledger-shop-${suffix}`,
        status: "ACTIVE",
        approvedAt: new Date(),
      },
    });
    const customer = await prisma.user.create({
      data: {
        email: `ledger_customer_${suffix}@example.com`,
        name: "Customer",
        passwordHash: await hashPassword("Customer1!"),
        role: "CUSTOMER",
        emailVerifiedAt: new Date(),
      },
    });
    const product = d(input.product ?? "1000.00");
    const delivery = d(input.delivery ?? "60.00");
    const fee = d(input.fee ?? "50.00");
    const order = await prisma.order.create({
      data: {
        orderNumber: `LEDGER-${suffix}`,
        customerId: customer.id,
        contactName: "Customer",
        contactPhone: "01712345678",
        shippingDistrictId: district.id,
        shippingDistrictName: district.name,
        shippingArea: "Area",
        shippingAddressLine: "House",
        paymentMethod: input.method,
        paymentStatus: "PAID",
        subtotal: product,
        deliveryTotal: delivery,
        grandTotal: product.plus(delivery),
      },
    });
    const shopOrder = await prisma.shopOrder.create({
      data: {
        shopOrderNumber: `LEDGER-${suffix}-1`,
        orderId: order.id,
        shopId: shop.id,
        status: input.status,
        subtotal: product,
        deliveryCharge: delivery,
        total: product.plus(delivery),
        commissionAmount: fee,
        sellerNetAmount: product.plus(delivery).minus(fee),
        pickedUpAt: input.status === "DELIVERED" || input.status === "SHIPPED" ? new Date() : null,
        deliveredAt: input.status === "DELIVERED" ? new Date() : null,
      },
    });
    return { order, shopOrder, profile, product, delivery, fee };
  }

  async function seedAdvance(f: Awaited<ReturnType<typeof orderFixture>>) {
    const total = f.product.plus(f.delivery);
    await ledger.postBatch(prisma, `seed_receipt:${f.shopOrder.id}`, [
      {
        account: "BUYER_RECEIPTS",
        amount: total,
        type: "PAYMENT_RECEIVED",
        orderId: f.order.id,
      },
      {
        account: "PLATFORM_HOLDINGS",
        amount: total,
        type: "PAYMENT_RECEIVED",
        orderId: f.order.id,
      },
    ]);
    if (f.shopOrder.status === "DELIVERED") {
      await ledger.postAdvanceDelivery(prisma, {
        shopOrderId: f.shopOrder.id,
        orderId: f.order.id,
        sellerProfileId: f.profile.id,
        total,
        commission: f.fee,
        net: total.minus(f.fee),
        releaseAt: new Date(Date.now() + 86_400_000),
      });
    }
  }

  async function releaseAdvance(f: Awaited<ReturnType<typeof orderFixture>>) {
    const net = f.product.plus(f.delivery).minus(f.fee);
    await ledger.postBatch(prisma, `seed_release:${f.shopOrder.id}`, [
      { account: "SELLER_PENDING", amount: net.negated(), type: "SELLER_RELEASE", sellerProfileId: f.profile.id, shopOrderId: f.shopOrder.id },
      { account: "SELLER_AVAILABLE", amount: net, type: "SELLER_RELEASE", sellerProfileId: f.profile.id, shopOrderId: f.shopOrder.id },
    ]);
  }

  async function effectRows(caseId: string) {
    return prisma.ledgerEntry.findMany({
      where: { batchId: `refund_case:${caseId}:paid` },
      orderBy: { amount: "asc" },
      select: { account: true, amount: true, type: true, reasonCode: true },
    });
  }

  function input(
    f: Awaited<ReturnType<typeof orderFixture>>,
    values: {
      stage: "PRE_BOOKING" | "BOOKED_NOT_PICKED" | "PICKED_NOT_DELIVERED" | "DELIVERED";
      cause: "CUSTOMER" | "SELLER" | "COURIER";
      customerRefund: string;
      productRefund: string;
      deliveryRefunded: string;
      deliveryKeptForSeller: string;
      feeReversal: string;
      reasonCode?: string;
      reasonText?: string;
    },
    caseId = randomUUID(),
  ) {
    return {
      caseId,
      shopOrderId: f.shopOrder.id,
      orderId: f.order.id,
      sellerProfileId: f.profile.id,
      paymentMethod: f.order.paymentMethod as "ADVANCE" | "COD",
      stage: values.stage,
      cause: values.cause,
      customerRefund: d(values.customerRefund),
      productRefund: d(values.productRefund),
      deliveryRefunded: d(values.deliveryRefunded),
      deliveryKeptForSeller: d(values.deliveryKeptForSeller),
      feeReversal: d(values.feeReversal),
      reasonCode: values.reasonCode ?? "TEST_REFUND",
      reasonText: values.reasonText ?? "Test refund reason",
    };
  }

  it("advance not handed over refunds from platform holdings", async () => {
    const f = await orderFixture({ method: "ADVANCE", status: "PENDING" });
    await seedAdvance(f);
    const caseId = randomUUID();
    await ledger.postRefundCasePaid(
      prisma,
      input(f, {
        stage: "PRE_BOOKING",
        cause: "CUSTOMER",
        customerRefund: "1060",
        productRefund: "1000",
        deliveryRefunded: "60",
        deliveryKeptForSeller: "0",
        feeReversal: "0",
      }, caseId),
    );
    expect(await effectRows(caseId)).toEqual([
      { account: "PLATFORM_HOLDINGS", amount: d("-1060.00"), type: "REFUND_PAID", reasonCode: "TEST_REFUND" },
      { account: "REFUNDS_PAID", amount: d("1060.00"), type: "REFUND_PAID", reasonCode: "TEST_REFUND" },
    ]);
  });

  it("advance picked customer refunds product and credits delivery to the seller", async () => {
    const f = await orderFixture({ method: "ADVANCE", status: "SHIPPED" });
    await seedAdvance(f);
    const caseId = randomUUID();
    await ledger.postRefundCasePaid(
      prisma,
      input(f, {
        stage: "PICKED_NOT_DELIVERED",
        cause: "CUSTOMER",
        customerRefund: "1000",
        productRefund: "1000",
        deliveryRefunded: "0",
        deliveryKeptForSeller: "60",
        feeReversal: "0",
      }, caseId),
    );
    expect(await effectRows(caseId)).toEqual([
      { account: "PLATFORM_HOLDINGS", amount: d("-1000.00"), type: "REFUND_PAID", reasonCode: "TEST_REFUND" },
      { account: "PLATFORM_HOLDINGS", amount: d("-60.00"), type: "REFUND_REVERSAL", reasonCode: "REFUND_DELIVERY_KEPT" },
      { account: "SELLER_AVAILABLE", amount: d("60.00"), type: "REFUND_REVERSAL", reasonCode: "REFUND_DELIVERY_KEPT" },
      { account: "REFUNDS_PAID", amount: d("1000.00"), type: "REFUND_PAID", reasonCode: "TEST_REFUND" },
    ]);
  });

  it.each([
    "SELLER",
    "COURIER",
  ] as const)("advance picked %s refunds product and delivery from holdings", async (cause) => {
    const f = await orderFixture({ method: "ADVANCE", status: "SHIPPED" });
    await seedAdvance(f);
    const caseId = randomUUID();
    await ledger.postRefundCasePaid(
      prisma,
      input(f, {
        stage: "PICKED_NOT_DELIVERED",
        cause,
        customerRefund: "1060",
        productRefund: "1000",
        deliveryRefunded: "60",
        deliveryKeptForSeller: "0",
        feeReversal: "0",
      }, caseId),
    );
    expect(await effectRows(caseId)).toEqual([
      { account: "PLATFORM_HOLDINGS", amount: d("-1060.00"), type: "REFUND_PAID", reasonCode: "TEST_REFUND" },
      { account: "REFUNDS_PAID", amount: d("1060.00"), type: "REFUND_PAID", reasonCode: "TEST_REFUND" },
    ]);
  });

  it("advance delivered customer reduces pending credit and reverses fee", async () => {
    const f = await orderFixture({ method: "ADVANCE", status: "DELIVERED" });
    await seedAdvance(f);
    const caseId = randomUUID();
    await ledger.postRefundCasePaid(
      prisma,
      input(f, {
        stage: "DELIVERED",
        cause: "CUSTOMER",
        customerRefund: "1000",
        productRefund: "1000",
        deliveryRefunded: "0",
        deliveryKeptForSeller: "60",
        feeReversal: "50",
      }, caseId),
    );
    expect(await effectRows(caseId)).toEqual([
      { account: "SELLER_PENDING", amount: d("-950.00"), type: "REFUND_REVERSAL", reasonCode: "TEST_REFUND" },
      { account: "PLATFORM_COMMISSION", amount: d("-50.00"), type: "REFUND_REVERSAL", reasonCode: "REFUND_FEE_REVERSAL" },
      { account: "REFUNDS_PAID", amount: d("1000.00"), type: "REFUND_PAID", reasonCode: "TEST_REFUND" },
    ]);
    expect((await ledger.reconcile()).balanced).toBe(true);
  });

  it.each([
    "SELLER",
    "COURIER",
  ] as const)("advance delivered %s refunds product and delivery from pending credit", async (cause) => {
    const f = await orderFixture({ method: "ADVANCE", status: "DELIVERED" });
    await seedAdvance(f);
    const caseId = randomUUID();
    await ledger.postRefundCasePaid(
      prisma,
      input(f, {
        stage: "DELIVERED",
        cause,
        customerRefund: "1060",
        productRefund: "1000",
        deliveryRefunded: "60",
        deliveryKeptForSeller: "0",
        feeReversal: "50",
      }, caseId),
    );
    expect(await effectRows(caseId)).toEqual([
      { account: "SELLER_PENDING", amount: d("-1010.00"), type: "REFUND_REVERSAL", reasonCode: "TEST_REFUND" },
      { account: "PLATFORM_COMMISSION", amount: d("-50.00"), type: "REFUND_REVERSAL", reasonCode: "REFUND_FEE_REVERSAL" },
      { account: "REFUNDS_PAID", amount: d("1060.00"), type: "REFUND_PAID", reasonCode: "TEST_REFUND" },
    ]);
  });

  it("advance delivered released customer creates a seller due for the shortfall", async () => {
    const f = await orderFixture({ method: "ADVANCE", status: "DELIVERED" });
    await seedAdvance(f);
    await releaseAdvance(f);
    const caseId = randomUUID();
    const data = input(f, {
      stage: "DELIVERED",
      cause: "CUSTOMER",
      customerRefund: "1000",
      productRefund: "1000",
      deliveryRefunded: "0",
      deliveryKeptForSeller: "60",
      feeReversal: "50",
    }, caseId);
    await ledger.postRefundCasePaid(prisma, data);
    expect(await effectRows(caseId)).toEqual([
      { account: "SELLER_AVAILABLE", amount: d("-950.00"), type: "REFUND_REVERSAL", reasonCode: "TEST_REFUND" },
      { account: "PLATFORM_COMMISSION", amount: d("-50.00"), type: "REFUND_REVERSAL", reasonCode: "REFUND_FEE_REVERSAL" },
      { account: "REFUNDS_PAID", amount: d("1000.00"), type: "REFUND_PAID", reasonCode: "TEST_REFUND" },
    ]);
    const repeatCount = await prisma.ledgerEntry.count({
      where: { batchId: `refund_case:${caseId}:paid` },
    });
    await ledger.postRefundCasePaid(prisma, data);
    expect(
      await prisma.ledgerEntry.count({ where: { batchId: `refund_case:${caseId}:paid` } }),
    ).toBe(repeatCount);
  });

  it("COD delivered customer posts a seller due and fee reversal", async () => {
    const f = await orderFixture({ method: "COD", status: "DELIVERED" });
    await ledger.postCodDues(prisma, {
      shopOrderId: f.shopOrder.id,
      orderId: f.order.id,
      sellerProfileId: f.profile.id,
      commission: f.fee,
    });
    const caseId = randomUUID();
    await ledger.postRefundCasePaid(
      prisma,
      input(f, {
        stage: "DELIVERED",
        cause: "CUSTOMER",
        customerRefund: "1000",
        productRefund: "1000",
        deliveryRefunded: "0",
        deliveryKeptForSeller: "60",
        feeReversal: "50",
        reasonCode: "COD_REFUND_CUSTOMER",
        reasonText: "Wrong plant delivered",
      }, caseId),
    );
    expect(await effectRows(caseId)).toEqual([
      { account: "COD_DUES", amount: d("-1000.00"), type: "ADJUSTMENT_DEBIT", reasonCode: "COD_REFUND_CUSTOMER" },
      { account: "COD_DUES", amount: d("50.00"), type: "REFUND_REVERSAL", reasonCode: "REFUND_FEE_REVERSAL" },
      { account: "COD_REFUNDS_PAID", amount: d("1000.00"), type: "REFUND_PAID", reasonCode: "COD_REFUND_CUSTOMER" },
    ]);
    const due = await prisma.ledgerEntry.findFirstOrThrow({
      where: { batchId: `refund_case:${caseId}:paid`, account: "COD_DUES", type: "ADJUSTMENT_DEBIT" },
    });
    expect(due.reasonText).toBe("Wrong plant delivered");
    expect(await ledger.balances(f.profile.id)).toMatchObject({ codDues: d("1000") });
  });

  it.each([
    "SELLER",
    "COURIER",
  ] as const)("COD delivered %s refunds product and delivery with a seller due", async (cause) => {
    const f = await orderFixture({ method: "COD", status: "DELIVERED" });
    await ledger.postCodDues(prisma, {
      shopOrderId: f.shopOrder.id,
      orderId: f.order.id,
      sellerProfileId: f.profile.id,
      commission: f.fee,
    });
    const caseId = randomUUID();
    await ledger.postRefundCasePaid(
      prisma,
      input(f, {
        stage: "DELIVERED",
        cause,
        customerRefund: "1060",
        productRefund: "1000",
        deliveryRefunded: "60",
        deliveryKeptForSeller: "0",
        feeReversal: "50",
        reasonCode: `COD_REFUND_${cause}`,
        reasonText: "Courier lost the parcel",
      }, caseId),
    );
    expect(await effectRows(caseId)).toEqual([
      { account: "COD_DUES", amount: d("-1060.00"), type: "ADJUSTMENT_DEBIT", reasonCode: `COD_REFUND_${cause}` },
      { account: "COD_DUES", amount: d("50.00"), type: "REFUND_REVERSAL", reasonCode: "REFUND_FEE_REVERSAL" },
      { account: "COD_REFUNDS_PAID", amount: d("1060.00"), type: "REFUND_PAID", reasonCode: `COD_REFUND_${cause}` },
    ]);
  });

  it("posts nothing for zero-refund COD pickup failures", async () => {
    const f = await orderFixture({ method: "COD", status: "SHIPPED" });
    const caseId = randomUUID();
    await ledger.postRefundCasePaid(
      prisma,
      input(f, {
        stage: "PICKED_NOT_DELIVERED",
        cause: "CUSTOMER",
        customerRefund: "0",
        productRefund: "0",
        deliveryRefunded: "0",
        deliveryKeptForSeller: "0",
        feeReversal: "0",
        reasonCode: "COD_REFUND_CUSTOMER",
        reasonText: "Customer refused delivery",
      }, caseId),
    );
    expect(await effectRows(caseId)).toEqual([]);
  });

  it("refuses a seller due entry without a reason", async () => {
    const f = await orderFixture({ method: "COD", status: "DELIVERED" });
    await expect(
      ledger.postRefundCasePaid(
        prisma,
        input(f, {
          stage: "DELIVERED",
          cause: "CUSTOMER",
          customerRefund: "1000",
          productRefund: "1000",
          deliveryRefunded: "0",
          deliveryKeptForSeller: "60",
          feeReversal: "50",
          reasonCode: "",
          reasonText: "",
        }),
      ),
    ).rejects.toThrow(/reasonCode and reasonText/);
  });
});


