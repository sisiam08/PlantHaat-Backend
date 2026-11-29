import { Module } from "@nestjs/common";

import { AuditModule } from "../audit/audit.module";
import { CodRiskModule } from "../cod-risk/cod-risk.module";
import { CourierModule } from "../courier/courier.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { SettingsModule } from "../settings/settings.module";
import { AdminRefundCaseController } from "./admin-refund-case.controller";
import { AdminRefundsController } from "./admin-refunds.controller";
import { CustomerRefundCaseController } from "./customer-refund-case.controller";
import { RefundCaseService } from "./refund-case.service";
import { RefundPolicyService } from "./refund-policy.service";
import { RefundsService } from "./refunds.service";

@Module({
  imports: [SettingsModule, NotificationsModule, AuditModule, CodRiskModule, CourierModule],
  controllers: [
    AdminRefundsController,
    AdminRefundCaseController,
    CustomerRefundCaseController,
  ],
  providers: [RefundsService, RefundPolicyService, RefundCaseService],
  exports: [RefundsService, RefundCaseService],
})
export class RefundsModule {}
