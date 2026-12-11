import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";

import { AppConfigService } from "../../config/app-config.service";
import { PrismaService } from "../../prisma/prisma.service";
import { ensureAdminAccount } from "./admin-bootstrap";

/**
 * Creates the configured production admin account once, after Prisma has
 * connected. Failures propagate so the process exits instead of reporting a
 * successful startup with an invalid admin configuration.
 */
@Injectable()
export class AdminBootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AdminBootstrapService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.isProduction) {
      return;
    }

    // PrismaService.onModuleInit has already awaited $connect before this hook.
    // Calling it again is a safe no-op that keeps the dependency explicit.
    await this.prisma.$connect();

    const { outcome } = await ensureAdminAccount(this.prisma, {
      email: this.config.values.ADMIN_EMAIL,
      password: this.config.values.ADMIN_PASSWORD,
      name: this.config.values.ADMIN_NAME,
    });

    this.logger.log(
      outcome === "created"
        ? "Admin account created during bootstrap"
        : "Admin account already present; left unchanged",
    );
  }
}
