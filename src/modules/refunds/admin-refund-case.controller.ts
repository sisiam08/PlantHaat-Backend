import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import type { Request } from "express";

import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { getRequestMeta } from "../../common/utils/request-meta";
import { Role } from "../../generated/prisma/enums";
import type { RefundCallOutcome, RefundCause } from "../../generated/prisma/enums";
import { RefundCaseService } from "./refund-case.service";

class ListRefundCasesDto {
  @IsOptional()
  @IsString()
  tab?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

class AddCallDto {
  @IsIn(["CONFIRMED", "NO_ANSWER", "WRONG_NUMBER", "REJECTED", "NOT_REACHED"])
  outcome!: RefundCallOutcome;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

class ConfirmCaseDto {
  @IsIn(["CUSTOMER", "SELLER", "COURIER"])
  cause!: RefundCause;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsString()
  amountOverride?: string;

  @IsOptional()
  @IsString()
  reauthToken?: string;
}

class PayCaseDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  trxId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsString()
  reauthToken?: string;

  @IsOptional()
  @IsBoolean()
  trxIdOverride?: boolean;
}

class RejectCaseDto {
  @IsString()
  @MaxLength(1000)
  reason!: string;
}

class CancelCaseDto {
  @IsString()
  @MaxLength(1000)
  reason!: string;
}

@ApiTags("Admin: refund cases")
@Roles(Role.ADMIN)
@Controller("admin/refund-cases")
export class AdminRefundCaseController {
  constructor(private readonly cases: RefundCaseService) {}

  @Get()
  @ApiOperation({ summary: "List refund cases" })
  list(@Query() query: ListRefundCasesDto) {
    return this.cases.list(query);
  }

  @Get(":id")
  @ApiOperation({ summary: "Refund case detail" })
  detail(@Param("id") id: string) {
    return this.cases.detail(id);
  }

  @Post(":id/calls")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Log a customer call attempt" })
  addCall(
    @Param("id") id: string,
    @Body() dto: AddCallDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.cases.addCall(id, dto, actor, getRequestMeta(request));
  }

  @Post(":id/confirm")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Classify cause and confirm the refund" })
  confirm(
    @Param("id") id: string,
    @Body() dto: ConfirmCaseDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.cases.confirm(id, dto, actor, getRequestMeta(request));
  }

  @Post(":id/pay")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Record the refund transaction ID" })
  pay(
    @Param("id") id: string,
    @Body() dto: PayCaseDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.cases.pay(id, dto, actor, getRequestMeta(request));
  }

  @Post(":id/reject")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reject a refund case" })
  reject(
    @Param("id") id: string,
    @Body() dto: RejectCaseDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.cases.reject(id, dto, actor, getRequestMeta(request));
  }

  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Cancel an active refund case" })
  cancel(
    @Param("id") id: string,
    @Body() dto: CancelCaseDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.cases.cancel(id, dto, actor, getRequestMeta(request));
  }
}

