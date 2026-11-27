import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";

import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import {
  ApiEnvelopeResponse,
  ApiPaginatedResponse,
} from "../../common/swagger/api-response.decorators";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { getRequestMeta } from "../../common/utils/request-meta";
import { Role } from "../../generated/prisma/enums";
import {
  AdminShopListItemDto,
  AdminShopReactivateDto,
  AdminShopSuspendDto,
} from "./dto/admin-response.dto";
import { AdminShopsService } from "./admin-shops.service";
import { DuesGraceDto } from "./dto/dues-grace.dto";
import { QueryShopsDto } from "./dto/query-shops.dto";
import { SuspendDto } from "./dto/suspend.dto";

@ApiTags("Admin: shops")
@Roles(Role.ADMIN)
@Controller("admin/shops")
export class AdminShopsController {
  constructor(private readonly adminShops: AdminShopsService) {}

  @Get()
  @ApiOperation({ summary: "List shops" })
  @ApiPaginatedResponse(AdminShopListItemDto)
  list(@Query() query: QueryShopsDto) {
    return this.adminShops.list(query);
  }

  @Post(":id/suspend")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Suspend a shop" })
  @ApiEnvelopeResponse(AdminShopSuspendDto)
  async suspend(
    @Param("id") id: string,
    @Body() dto: SuspendDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    await this.adminShops.suspend(id, dto.reason, actor, getRequestMeta(request));
    return { suspended: true };
  }

  @Post(":id/dues-grace")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Keep a shop visible above the COD dues limit" })
  setDuesGrace(
    @Param("id") id: string,
    @Body() dto: DuesGraceDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.adminShops.setDuesGrace(id, dto, actor, getRequestMeta(request));
  }

  @Delete(":id/dues-grace")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "End a COD dues grace window" })
  clearDuesGrace(
    @Param("id") id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.adminShops.clearDuesGrace(id, actor, getRequestMeta(request));
  }

  @Post(":id/reactivate")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reactivate a shop" })
  @ApiEnvelopeResponse(AdminShopReactivateDto)
  async reactivate(
    @Param("id") id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    await this.adminShops.reactivate(id, actor, getRequestMeta(request));
    return { reactivated: true };
  }
}
