import { Body, Controller, Get, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";

import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { getRequestMeta } from "../../common/utils/request-meta";
import { Role } from "../../generated/prisma/enums";
import { CourierClaimService } from "./courier-claim.service";
import {
  CreateCourierClaimDto,
  QueryCourierClaimsDto,
  UpdateCourierClaimDto,
} from "./dto/courier-claim.dto";

@ApiTags("Admin courier claims")
@Roles(Role.ADMIN)
@Controller("admin/courier/claims")
export class AdminCourierClaimController {
  constructor(private readonly claims: CourierClaimService) {}

  @Get()
  @ApiOperation({ summary: "List Steadfast claims" })
  list(@Query() query: QueryCourierClaimsDto) {
    return this.claims.list(query);
  }

  @Post()
  @ApiOperation({ summary: "Open a Steadfast claim manually" })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateCourierClaimDto,
    @Req() request: Request,
  ) {
    return this.claims.create(dto, actor, getRequestMeta(request));
  }

  @Get(":id")
  @ApiOperation({ summary: "Read a Steadfast claim" })
  detail(@Param("id") id: string) {
    return this.claims.detail(id);
  }

  @Get(":id/packet")
  @ApiOperation({ summary: "Build the printable claim packet and English email" })
  packet(
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id") id: string,
    @Req() request: Request,
  ) {
    return this.claims.packet(id, actor, getRequestMeta(request));
  }

  @Patch(":id")
  @ApiOperation({ summary: "Update claim status, amounts and notes" })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id") id: string,
    @Body() dto: UpdateCourierClaimDto,
    @Req() request: Request,
  ) {
    return this.claims.update(id, dto, actor, getRequestMeta(request));
  }
}
