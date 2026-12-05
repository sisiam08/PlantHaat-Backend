import { Module } from "@nestjs/common";

import { DeliveryQuoteModule } from "../delivery-quote/delivery-quote.module";
import { SettingsModule } from "../settings/settings.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { UploadsModule } from "../uploads/uploads.module";
import { DeliveryService } from "./delivery.service";
import { SellerApplicationController } from "./seller-application.controller";
import { SellerContextService } from "./seller-context.service";
import { SellerShopController } from "./seller-shop.controller";
import { SellersService } from "./sellers.service";
import { ShopsService } from "./shops.service";

@Module({
  imports: [NotificationsModule, UploadsModule, DeliveryQuoteModule, SettingsModule],
  controllers: [SellerApplicationController, SellerShopController],
  providers: [SellersService, ShopsService, DeliveryService, SellerContextService],
  exports: [SellersService, ShopsService, DeliveryService, SellerContextService],
})
export class SellersModule {}

