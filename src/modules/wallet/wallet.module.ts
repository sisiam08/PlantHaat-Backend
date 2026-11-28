import { Module } from "@nestjs/common";

import { NotificationsModule } from "../notifications/notifications.module";
import { SellersModule } from "../sellers/sellers.module";
import { AdminWalletController } from "./admin-wallet.controller";
import { SellerEarningsReportController } from "./seller-earnings-report.controller";
import { SellerEarningsReportService } from "./seller-earnings-report.service";
import { SellerWalletController } from "./seller-wallet.controller";
import { WalletService } from "./wallet.service";

@Module({
  imports: [SellersModule, NotificationsModule],
  controllers: [
    SellerWalletController,
    AdminWalletController,
    SellerEarningsReportController,
  ],
  providers: [WalletService, SellerEarningsReportService],
  exports: [WalletService],
})
export class WalletModule {}
