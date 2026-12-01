import { Module } from "@nestjs/common";

import { NotificationsModule } from "../notifications/notifications.module";
import { SellersModule } from "../sellers/sellers.module";
import { UploadsModule } from "../uploads/uploads.module";
import { ProductKindsController } from "./product-kinds.controller";
import { ProductViewsService } from "./product-views.service";
import { PublicProductsController } from "./public-products.controller";
import { PublicProductsService } from "./public-products.service";
import { SellerProductsController } from "./seller-products.controller";
import { SellerProductsService } from "./seller-products.service";

@Module({
  imports: [SellersModule, NotificationsModule, UploadsModule],
  controllers: [SellerProductsController, PublicProductsController, ProductKindsController],
  providers: [SellerProductsService, PublicProductsService, ProductViewsService],
  exports: [SellerProductsService, PublicProductsService],
})
export class ProductsModule {}
