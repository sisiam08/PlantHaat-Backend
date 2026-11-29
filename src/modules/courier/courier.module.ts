import { forwardRef, Module } from "@nestjs/common";

import { NotificationsModule } from "../notifications/notifications.module";
import { OrdersModule } from "../orders/orders.module";
import { SellersModule } from "../sellers/sellers.module";
import { AdminCourierController } from "./admin-courier.controller";
import { AdminCourierService } from "./admin-courier.service";
import { CourierBookingService } from "./courier-booking.service";
import { CourierConnectionService } from "./courier-connection.service";
import { CourierCryptoService } from "./courier-crypto.service";
import { CourierJobQueueService } from "./courier-job-queue.service";
import { CourierPayoutService } from "./courier-payout.service";
import { CourierRetentionService } from "./courier-retention.service";
import { DeliveryVarianceService } from "./delivery-variance.service";
import { CourierJobsService } from "./courier-jobs.service";
import { CourierStatsService } from "./courier-stats.service";
import { CourierSyncService } from "./courier-sync.service";
import { CourierWebhookController } from "./courier-webhook.controller";
import { SellerCourierController } from "./seller-courier.controller";
import { SteadfastCourierClient } from "./steadfast-courier.client";

@Module({
  imports: [
    NotificationsModule,
    SellersModule,
    forwardRef(() => OrdersModule),
  ],
  controllers: [
    SellerCourierController,
    AdminCourierController,
    CourierWebhookController,
  ],
  providers: [
    CourierCryptoService,
    SteadfastCourierClient,
    CourierConnectionService,
    CourierBookingService,
    CourierSyncService,
    CourierStatsService,
    CourierJobsService,
    CourierJobQueueService,
    CourierRetentionService,
    CourierPayoutService,
    CourierRetentionService,
    DeliveryVarianceService,
    AdminCourierService,
  ],
  exports: [
    CourierCryptoService,
    SteadfastCourierClient,
    CourierConnectionService,
    CourierBookingService,
    CourierSyncService,
    CourierStatsService,
    CourierJobsService,
    CourierJobQueueService,
    AdminCourierService,
  ],
})
export class CourierModule {}
