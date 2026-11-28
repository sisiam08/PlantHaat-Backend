import { Controller, Get, Header, Query, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";

import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import { SellerApprovedGuard } from "../../common/guards/seller-approved.guard";
import { Role } from "../../generated/prisma/enums";
import {
  SellerEarningsReportService,
  type EarningsReportQuery,
} from "./seller-earnings-report.service";

@ApiTags("Seller: earnings report")
@Roles(Role.SELLER)
@UseGuards(SellerApprovedGuard)
@Controller("seller/earnings-report")
export class SellerEarningsReportController {
  constructor(private readonly report: SellerEarningsReportService) {}

  @Get()
  @ApiOperation({ summary: "Stored per-order earnings breakdown for a Dhaka date range" })
  get(@CurrentUser("id") userId: string, @Query() query: EarningsReportQuery) {
    return this.report.report(userId, query);
  }

  @Get("export")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @ApiOperation({ summary: "CSV earnings report" })
  csv(@CurrentUser("id") userId: string, @Query() query: EarningsReportQuery) {
    return this.report.csv(userId, query);
  }
}
