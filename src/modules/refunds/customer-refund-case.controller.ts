import {
  Body,
  Controller,
  Get,
  Headers,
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
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { getRequestMeta } from "../../common/utils/request-meta";
import { Role } from "../../generated/prisma/enums";
import {
  CreateCustomerRefundDto,
  QueryCustomerRefundDto,
} from "./dto/customer-refund.dto";
import { RefundCaseService } from "./refund-case.service";

@ApiTags("Customer refunds")
@Roles(Role.CUSTOMER, Role.SELLER)
@Controller("refunds/cases")
export class CustomerRefundCaseController {
  constructor(private readonly cases: RefundCaseService) {}

  @Get()
  @ApiOperation({ summary: "List my refund cases, optionally for one order or shop order" })
  list(@CurrentUser("id") customerId: string, @Query() query: QueryCustomerRefundDto) {
    return this.cases.customerList(customerId, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Request a refund for an eligible order" })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateCustomerRefundDto,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Req() request: Request,
  ) {
    return this.cases.createCustomerRequest(
      actor.id,
      { ...dto, idempotencyKey },
      actor,
      getRequestMeta(request),
    );
  }

  @Get(":id")
  @ApiOperation({ summary: "Read one of my refund cases" })
  detail(@CurrentUser("id") customerId: string, @Param("id") id: string) {
    return this.cases.customerDetail(id, customerId);
  }
}
