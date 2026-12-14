import { jest } from "@jest/globals";

import type { PrismaService } from "../../prisma/prisma.service";
import type { SettingsService } from "../settings/settings.service";
import { AddressesService } from "./addresses.service";
import type { UpdateAddressDto } from "./dto/update-address.dto";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();

function createService() {
  const prisma = {
    address: { findFirst: mockFn(), update: mockFn(), count: mockFn() },
    district: { findUnique: mockFn() },
    thana: { findFirst: mockFn() },
    $transaction: mockFn(),
  };
  prisma.$transaction.mockImplementation(async (op: unknown) =>
    typeof op === "function" ? (op(prisma) as unknown) : Promise.all(op as never),
  );
  prisma.district.findUnique.mockResolvedValue({ name: "Chattogram" });
  prisma.address.findFirst.mockResolvedValue({ id: "a1", districtId: 2, thanaId: "t1" });
  const settings = { get: mockFn() } as unknown as SettingsService;
  const service = new AddressesService(prisma as unknown as PrismaService, settings);
  return { service, prisma };
}

function updatedData(prisma: ReturnType<typeof createService>["prisma"]) {
  return (prisma.address.update.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
}

describe("AddressesService.update", () => {
  it("explicitly clears thana and postal code when null is sent", async () => {
    const { service, prisma } = createService();
    prisma.address.update.mockResolvedValue({
      id: "a1",
      label: null,
      recipientName: "Rahim",
      phone: "01712345678",
      districtId: 2,
      thanaId: null,
      thana: null,
      area: "Pahartali",
      addressLine: "12 Road",
      postalCode: null,
      cityScope: "NA",
      isDefault: false,
      createdAt: new Date(),
      district: { id: 2, name: "Chattogram", nameBn: "চট্টগ্রাম", division: "Chattogram" },
    });

    await service.update(
      "u1",
      "a1",
      { thanaId: null, postalCode: null } as unknown as UpdateAddressDto,
    );

    expect(updatedData(prisma).thana).toEqual({ disconnect: true });
    expect(updatedData(prisma).postalCode).toBeNull();
  });

  it("keeps the stored thana when the field is omitted", async () => {
    const { service, prisma } = createService();
    prisma.address.update.mockResolvedValue({
      id: "a1",
      label: null,
      recipientName: "Rahim",
      phone: "01712345678",
      districtId: 2,
      thanaId: "t1",
      thana: null,
      area: "Pahartali",
      addressLine: "12 Road",
      postalCode: "4000",
      cityScope: "NA",
      isDefault: false,
      createdAt: new Date(),
      district: { id: 2, name: "Chattogram", nameBn: "চট্টগ্রাম", division: "Chattogram" },
    });

    await service.update("u1", "a1", { postalCode: "4000" });

    expect(updatedData(prisma)).not.toHaveProperty("thana");
    expect(updatedData(prisma).postalCode).toBe("4000");
  });
});
