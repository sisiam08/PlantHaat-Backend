import { jest } from "@jest/globals";

import type { MailService } from "../mail/mail.service";
import type { PrismaService } from "../../prisma/prisma.service";
import type { NotificationsService } from "./notifications.service";
import { NotificationsListener } from "./notifications.listener";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();

function createListener() {
  const notifications = { create: mockFn(), createForAdmins: mockFn() };
  const listener = new NotificationsListener(
    notifications as unknown as NotificationsService,
    {} as MailService,
    {} as PrismaService,
  );
  return { listener, notifications };
}

describe("NotificationsListener order.placed", () => {
  it("creates one deep-linked notification for one shop", async () => {
    const { listener, notifications } = createListener();
    await listener.handleOrderPlaced({
      orderId: "o1",
      customerId: "c1",
      sellerUserIds: ["u1"],
      sellerShopOrders: [{ userId: "u1", shopOrderId: "so1", shopName: "Fern House" }],
    });

    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        body: "You have a new order from Fern House to confirm.",
        data: { orderId: "o1", shopOrderId: "so1", shopName: "Fern House" },
      }),
    );
  });

  it("keeps every shop order when one seller owns multiple shops", async () => {
    const { listener, notifications } = createListener();
    await listener.handleOrderPlaced({
      orderId: "o1",
      customerId: "c1",
      sellerUserIds: ["u1"],
      sellerShopOrders: [
        { userId: "u1", shopOrderId: "so1", shopName: "Fern House" },
        { userId: "u1", shopOrderId: "so2", shopName: "Cactus Corner" },
      ],
    });

    expect(notifications.create).toHaveBeenCalledTimes(2);
    const ids = (notifications.create.mock.calls as unknown[][]).map(
      (call) => (call[0] as { data: { shopOrderId: string } }).data.shopOrderId,
    );
    expect(ids).toEqual(["so1", "so2"]);
  });

  it("creates separate deep-linked notifications for multiple sellers", async () => {
    const { listener, notifications } = createListener();
    await listener.handleOrderPlaced({
      orderId: "o1",
      customerId: "c1",
      sellerUserIds: ["u1", "u2"],
      sellerShopOrders: [
        { userId: "u1", shopOrderId: "so1", shopName: "Fern House" },
        { userId: "u2", shopOrderId: "so2", shopName: "Cactus Corner" },
      ],
    });

    expect(notifications.create).toHaveBeenCalledTimes(2);
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        data: { orderId: "o1", shopOrderId: "so1", shopName: "Fern House" },
      }),
    );
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u2",
        data: { orderId: "o1", shopOrderId: "so2", shopName: "Cactus Corner" },
      }),
    );
  });

  it("does not duplicate a notification when seller ids repeat", async () => {
    const { listener, notifications } = createListener();
    await listener.handleOrderPlaced({
      orderId: "o1",
      customerId: "c1",
      sellerUserIds: ["u1", "u1"],
      sellerShopOrders: [{ userId: "u1", shopOrderId: "so1" }],
    });

    expect(notifications.create).toHaveBeenCalledTimes(1);
  });

  it("falls back to the order id when no shop context is available", async () => {
    const { listener, notifications } = createListener();
    await listener.handleOrderPlaced({
      orderId: "o1",
      customerId: "c1",
      sellerUserIds: ["u1"],
    });

    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { orderId: "o1" } }),
    );
  });
});
