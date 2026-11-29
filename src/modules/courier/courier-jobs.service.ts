import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";

import type { CourierJobType } from "../../generated/prisma/enums";
import { PrismaService } from "../../prisma/prisma.service";
import { CourierSyncService } from "./courier-sync.service";

@Injectable()
export class CourierJobsService {
  private readonly logger = new Logger(CourierJobsService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sync: CourierSyncService,
  ) {}

  @Cron(CronExpression.EVERY_30_SECONDS)
  async processDue(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const now = new Date();
      const stale = new Date(now.getTime() - 5 * 60_000);
      const ids = await this.prisma.$queryRaw<{ id: string }[]>`
        UPDATE "CourierJob"
        SET "lockedAt" = ${now}
        WHERE "id" IN (
          SELECT "id" FROM "CourierJob"
          WHERE "runAt" <= ${now}
            AND ("lockedAt" IS NULL OR "lockedAt" < ${stale})
          ORDER BY "runAt" ASC
          LIMIT 20
          FOR UPDATE SKIP LOCKED
        )
        RETURNING "id"
      `;
      if (ids.length === 0) return;
      const idList = ids.map((row) => row.id);
      const jobs = await this.prisma.courierJob.findMany({
        where: { id: { in: idList } },
      });
      for (const job of jobs) {
        try {
          await this.sync.processJob(job);
          await this.prisma.courierJob.delete({ where: { id: job.id } });
        } catch (error) {
          const message = error instanceof Error ? error.message : "unknown";
          const attempts = job.attempts + 1;
          const max = job.type === "PICKUP_REQUEST" ? 6 : 5;
          if (attempts >= max) {
            await this.sync.handleExhaustedJob(job, message);
            await this.prisma.courierJob.delete({ where: { id: job.id } });
            continue;
          }
          await this.prisma.courierJob.update({
            where: { id: job.id },
            data: {
              attempts,
              lockedAt: null,
              lastError: message.slice(0, 500),
              runAt: new Date(Date.now() + backoffMs(job.type, attempts)),
            },
          });
        }
      }
    } catch (error) {
      this.logger.warn(
        `Courier job sweep failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
    } finally {
      this.running = false;
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async alertCancelApprovalPending(): Promise<void> {
    try {
      await this.sync.alertCancelApprovalPending();
    } catch (error) {
      this.logger.warn(
        `Cancellation-approval alert failed: ${
          error instanceof Error ? error.message : "unknown"
        }`,
      );
    }
  }

  @Cron("*/2 * * * *")
  async enqueuePolling(): Promise<void> {
    try {
      await this.sync.enqueueDuePolls();
    } catch (error) {
      this.logger.warn(
        `Courier polling enqueue failed: ${
          error instanceof Error ? error.message : "unknown"
        }`,
      );
    }
  }
}

function backoffMs(type: CourierJobType, attempts: number): number {
  if (type === "PICKUP_REQUEST") {
    const table = [30_000, 120_000, 600_000, 3_600_000, 21_600_000];
    return table[Math.min(attempts - 1, table.length - 1)];
  }
  const table = [60_000, 120_000, 300_000, 900_000, 3_600_000];
  return table[Math.min(attempts - 1, table.length - 1)];
}


