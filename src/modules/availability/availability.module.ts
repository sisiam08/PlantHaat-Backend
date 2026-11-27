import { Global, Module } from "@nestjs/common";

import { NotificationsModule } from "../notifications/notifications.module";
import { ShopAvailabilityService } from "./shop-availability.service";

@Global()
@Module({
  imports: [NotificationsModule],
  providers: [ShopAvailabilityService],
  exports: [ShopAvailabilityService],
})
export class AvailabilityModule {}
