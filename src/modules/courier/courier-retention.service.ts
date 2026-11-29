import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";

import { PrismaService } from "../../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";

@Injectable()
export class CourierRetentionService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CourierRetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.purge();
  }

  @Cron("35 3 * * *")
  async purge(): Promise<{ webhooks: number; attempts: number }> {
    const [webhookDays, attemptDays] = await Promise.all([
      this.settings.getNumber("courier.webhookRetentionDays"),
      this.settings.getNumber("courier.attemptRetentionDays"),
    ]);
    const webhookCutoff = new Date(Date.now() - webhookDays * 86_400_000);
    const attemptCutoff = new Date(Date.now() - attemptDays * 86_400_000);
    try {
      const [webhooks, attempts] = await Promise.all([
        this.prisma.courierWebhookEvent.deleteMany({
          where: { processedAt: { not: null, lte: webhookCutoff } },
        }),
        this.prisma.courierBookingAttempt.deleteMany({
          where: { startedAt: { lte: attemptCutoff } },
        }),
      ]);
      if (webhooks.count > 0 || attempts.count > 0) {
        this.logger.log(
          `Courier retention purged webhooks=${webhooks.count} attempts=${attempts.count}`,
        );
      }
      return { webhooks: webhooks.count, attempts: attempts.count };
    } catch (error) {
      this.logger.warn(
        `Courier retention purge failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
      return { webhooks: 0, attempts: 0 };
    }
  }
}
