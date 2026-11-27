import { Injectable } from "@nestjs/common";

import { Prisma } from "../../generated/prisma/client";
import type { CourierJobType } from "../../generated/prisma/enums";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class CourierJobQueueService {
  constructor(private readonly prisma: PrismaService) {}

  enqueue(
    type: CourierJobType,
    payload: Record<string, unknown>,
    options: { runAt?: Date; attempts?: number } = {},
  ): Promise<void> {
    return this.prisma.courierJob
      .create({
        data: {
          type,
          payload: payload as Prisma.InputJsonValue,
          runAt: options.runAt ?? new Date(),
          attempts: options.attempts ?? 0,
        },
      })
      .then(() => undefined);
  }
}
