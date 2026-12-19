import { jest } from "@jest/globals";
import type { EventEmitter2 } from "@nestjs/event-emitter";

import { ErrorCode } from "../../common/errors/error-codes";
import type { PrismaService } from "../../prisma/prisma.service";
import type { AuditService } from "../audit/audit.service";
import type { OrdersService } from "../orders/orders.service";
import type { StorageService } from "../uploads/storage/storage.types";
import { AdminSellersService } from "./admin-sellers.service";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();

function setup() {
  const prisma = {
    sellerDocument: { findFirst: mockFn() },
  } as unknown as PrismaService;
  const storage = { getPrivateUrl: mockFn() } as unknown as StorageService;
  const service = new AdminSellersService(
    prisma,
    {} as AuditService,
    {} as EventEmitter2,
    {} as OrdersService,
    storage,
  );
  return { service, prisma, storage };
}

describe("AdminSellersService.getDocumentPath", () => {
  it("returns the private storage URL for the applicant's own document", async () => {
    const { service, prisma, storage } = setup();
    (prisma.sellerDocument.findFirst as unknown as MockFn).mockResolvedValue({
      fileKey: "planthaat/prod/private/seller-docs/doc-1.pdf",
    });
    (storage.getPrivateUrl as unknown as MockFn).mockResolvedValue(
      "https://signed.example/doc",
    );

    await expect(service.getDocumentPath("sp1", "doc1")).resolves.toBe(
      "https://signed.example/doc",
    );

    expect(prisma.sellerDocument.findFirst).toHaveBeenCalledWith({
      where: {
        id: "doc1",
        sellerProfileId: "sp1",
        sellerProfile: expect.objectContaining({ status: { not: "DRAFT" } }),
      },
      select: { fileKey: true },
    });
    expect(storage.getPrivateUrl).toHaveBeenCalledWith(
      "planthaat/prod/private/seller-docs/doc-1.pdf",
    );
  });

  it("does not return a document that belongs to another seller profile", async () => {
    const { service, prisma, storage } = setup();
    (prisma.sellerDocument.findFirst as unknown as MockFn).mockResolvedValue(null);

    await expect(service.getDocumentPath("other-profile", "doc1")).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
    expect(storage.getPrivateUrl).not.toHaveBeenCalled();
  });

  it("returns the same safe error for a missing document id", async () => {
    const { service, prisma } = setup();
    (prisma.sellerDocument.findFirst as unknown as MockFn).mockResolvedValue(null);

    await expect(service.getDocumentPath("sp1", "missing")).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it("does not expose documents of a DRAFT or unsubmitted profile", async () => {
    const { service, prisma, storage } = setup();
    (prisma.sellerDocument.findFirst as unknown as MockFn).mockResolvedValue(null);

    await expect(service.getDocumentPath("sp1", "doc1")).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
    expect(prisma.sellerDocument.findFirst).toHaveBeenCalledWith({
      where: {
        id: "doc1",
        sellerProfileId: "sp1",
        sellerProfile: {
          status: { not: "DRAFT" },
          OR: [
            { submittedAt: { not: null } },
            { status: { in: ["APPROVED", "SUSPENDED"] } },
          ],
        },
      },
      select: { fileKey: true },
    });
    expect(storage.getPrivateUrl).not.toHaveBeenCalled();
  });
});
