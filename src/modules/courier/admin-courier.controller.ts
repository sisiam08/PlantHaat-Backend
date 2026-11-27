import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";

import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import { Role } from "../../generated/prisma/enums";
import { AdminCourierService } from "./admin-courier.service";
import {
  AdminCourierQueryDto,
  CourierPayoutQueryDto,
  ResolveCourierIssueDto,
  ResolvePartialDeliveryDto,
  VarianceQueryDto,
} from "./dto/courier.dto";

@ApiTags("Admin courier")
@Roles(Role.ADMIN)
@Controller("admin/courier")
export class AdminCourierController {
  constructor(private readonly service: AdminCourierService) {}

  @Get("connections")
  @ApiOperation({ summary: "Seller Steadfast connections" })
  connections(@Query() query: AdminCourierQueryDto) {
    return this.service.connections(query);
  }

  @Post("connections/:id/disable")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Force a connection back to manual mode" })
  disable(@CurrentUser("id") actorId: string, @Param("id") id: string) {
    return this.service.setStatus(id, actorId, "DISABLED_BY_ADMIN");
  }

  @Post("connections/:id/enable")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Re-enable a disabled connection" })
  enable(@CurrentUser("id") actorId: string, @Param("id") id: string) {
    return this.service.setStatus(id, actorId, "ACTIVE");
  }

  @Get("issues")
  @ApiOperation({ summary: "Courier issue queue" })
  issues(@Query() query: AdminCourierQueryDto) {
    return this.service.issues(query);
  }

  @Post("issues/:id/resolve")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Resolve or dismiss a courier issue" })
  resolve(
    @CurrentUser("id") actorId: string,
    @Param("id") id: string,
    @Body() dto: ResolveCourierIssueDto,
  ) {
    return this.service.resolveIssue(id, actorId, dto);
  }

  @Post("issues/:id/resolve-partial")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Resolve a partial-delivery issue with a recorded outcome" })
  resolvePartial(
    @CurrentUser("id") actorId: string,
    @Param("id") id: string,
    @Body() dto: ResolvePartialDeliveryDto,
  ) {
    return this.service.resolvePartialIssue(id, actorId, dto);
  }

  @Get("payouts")
  @ApiOperation({ summary: "List Steadfast payouts and matched lines" })
  payouts(@Query() query: CourierPayoutQueryDto) {
    return this.service.payouts(query);
  }

  @Post("payouts/sync")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Queue a payout sync for every active connection" })
  syncPayouts(@CurrentUser("id") actorId: string) {
    return this.service.syncPayouts(actorId);
  }

  @Get("variance")
  @ApiOperation({ summary: "Delivery charge quote vs actual variance report" })
  variance(@Query() query: VarianceQueryDto) {
    return this.service.varianceReport(query);
  }

  @Get("booking-failures")
  @ApiOperation({ summary: "Failed or unknown booking attempts" })
  bookingFailures(@Query() query: AdminCourierQueryDto) {
    return this.service.bookingFailures(query);
  }

  @Get("webhooks")
  @ApiOperation({ summary: "Raw webhook event viewer" })
  webhooks(@Query() query: AdminCourierQueryDto) {
    return this.service.webhooks(query);
  }

  @Post("webhooks/:id/replay")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Replay a stored webhook through the mapping" })
  replay(@CurrentUser("id") actorId: string, @Param("id") id: string) {
    return this.service.replayWebhook(id, actorId);
  }

  @Post("shop-orders/:id/retry-pickup")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Admin-only pickup retry" })
  retryPickup(@CurrentUser("id") actorId: string, @Param("id") id: string) {
    return this.service.retryPickup(id, actorId);
  }
}



