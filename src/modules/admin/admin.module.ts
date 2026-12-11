import { Module } from "@nestjs/common";

import { OrdersModule } from "../orders/orders.module";
import { UploadsModule } from "../uploads/uploads.module";
import { AdminAuditController } from "./admin-audit.controller";
import { AdminBootstrapService } from "./admin-bootstrap.service";
import { AdminCategoriesController } from "./admin-categories.controller";
import { AdminCategoriesService } from "./admin-categories.service";
import { AdminPaymentsController } from "./admin-payments.controller";
import { AdminPaymentsService } from "./admin-payments.service";
import { AdminProductsController } from "./admin-products.controller";
import { AdminProductsService } from "./admin-products.service";
import { AdminSellersController } from "./admin-sellers.controller";
import { AdminSellersService } from "./admin-sellers.service";
import { AdminSuspendedSellersController } from "./admin-suspended-sellers.controller";
import { AdminShopsController } from "./admin-shops.controller";
import { AdminShopsService } from "./admin-shops.service";
import { AdminUploadsController } from "./admin-uploads.controller";
import { AdminUsersController } from "./admin-users.controller";
import { AdminUsersService } from "./admin-users.service";

@Module({
  imports: [OrdersModule, UploadsModule],
  controllers: [
    AdminUsersController,
    AdminSellersController,
    AdminSuspendedSellersController,
    AdminShopsController,
    AdminProductsController,
    AdminCategoriesController,
    AdminPaymentsController,
    AdminAuditController,
    AdminUploadsController,
  ],
  providers: [
    AdminBootstrapService,
    AdminUsersService,
    AdminSellersService,
    AdminShopsService,
    AdminProductsService,
    AdminCategoriesService,
    AdminPaymentsService,
  ],
})
export class AdminModule {}
