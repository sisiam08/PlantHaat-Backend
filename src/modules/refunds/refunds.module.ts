import { Module } from "@nestjs/common";

import { AuditModule } from "../audit/audit.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { PaymentsModule } from "../payments/payments.module";
import { SettingsModule } from "../settings/settings.module";
import { AdminRefundCaseController } from "./admin-refund-case.controller";
import { AdminRefundsController } from "./admin-refunds.controller";
import { RefundCaseService } from "./refund-case.service";
import { RefundPolicyService } from "./refund-policy.service";
import { RefundsService } from "./refunds.service";

@Module({
  imports: [SettingsModule, PaymentsModule, NotificationsModule, AuditModule],
  controllers: [AdminRefundsController, AdminRefundCaseController],
  providers: [RefundsService, RefundPolicyService, RefundCaseService],
  exports: [RefundsService, RefundCaseService],
})
export class RefundsModule {}
