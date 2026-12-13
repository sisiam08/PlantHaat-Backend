import { describe, expect, it, jest } from "@jest/globals";

import type { PrismaService } from "../../prisma/prisma.service";
import type { QueryProductsDto } from "./dto/query-products.dto";
import { PublicProductsService } from "./public-products.service";

/**
 * Regression: catalog pagination is read-only and must not run inside Prisma's
 * interactive `$transaction` (its default 5000 ms cap surfaces as a 500 under
 * Neon latency). We simulate the timeout and require the list to still work.
 */
describe("PublicProductsService read-only pagination", () => {
  function serviceWithFailingTransaction() {
    const prisma = {
      product: {
        findMany: jest.fn(async () => []),
        count: jest.fn(async () => 0),
      },
      shop: {
        findMany: jest.fn(async () => []),
        count: jest.fn(async () => 0),
      },
      $transaction: jest.fn(() => {
        throw new Error(
          "Transaction API error: The timeout for this transaction was 5000 ms, however 5800 ms passed",
        );
      }),
    };
    const service = new PublicProductsService(prisma as unknown as PrismaService);
    return { service, prisma };
  }

  it("lists products without an interactive transaction", async () => {
    const { service, prisma } = serviceWithFailingTransaction();
    const result = await service.list({} as QueryProductsDto);
    expect(result).toMatchObject({ data: [] });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("lists shops without an interactive transaction", async () => {
    const { service, prisma } = serviceWithFailingTransaction();
    const result = await service.listShops({});
    expect(result).toMatchObject({ data: [] });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
