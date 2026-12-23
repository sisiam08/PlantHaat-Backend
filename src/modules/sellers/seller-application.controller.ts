import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import { ApiNoContentResponse, ApiOperation, ApiTags } from "@nestjs/swagger";

import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import {
  ApiEnvelopeArrayResponse,
  ApiEnvelopeResponse,
} from "../../common/swagger/api-response.decorators";
import { Role } from "../../generated/prisma/enums";
import { getRequestMeta } from "../../common/utils/request-meta";
import { AddDocumentDto } from "./dto/add-document.dto";
import { CreatePayoutAccountDto } from "./dto/create-payout-account.dto";
import {
  SellerApplicationDto,
  SellerDocumentDto,
  SellerPayoutAccountDto,
} from "./dto/seller-response.dto";
import { SubmitSellerApplicationDto } from "./dto/submit-seller-application.dto";
import { UpdateApplicationDto } from "./dto/update-application.dto";
import { UpdateOnboardingDto } from "./dto/update-onboarding.dto";
import { UpdatePersonalStepDto } from "./dto/update-personal-step.dto";
import { UpdateShopStepDto } from "./dto/update-shop-step.dto";
import { SellersService } from "./sellers.service";

@ApiTags("Seller onboarding")
@Roles(Role.CUSTOMER, Role.SELLER)
@Controller("seller")
export class SellerApplicationController {
  constructor(private readonly sellersService: SellersService) {}

  @Post("application/start")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Disabled legacy draft start; submit the complete application instead",
    deprecated: true,
  })
  @ApiEnvelopeResponse(SellerApplicationDto)
  startApplication(@CurrentUser("id") userId: string) {
    return this.sellersService.startApplication(userId);
  }

  @Get("application")
  @ApiOperation({ summary: "Get the seller application" })
  @ApiEnvelopeResponse(SellerApplicationDto)
  getApplication(@CurrentUser("id") userId: string) {
    return this.sellersService.getApplication(userId);
  }

  @Patch("application")
  @ApiOperation({
    summary: "Disabled legacy draft update; submit the complete application instead",
    deprecated: true,
  })
  @ApiEnvelopeResponse(SellerApplicationDto)
  updateApplication(@CurrentUser("id") userId: string, @Body() dto: UpdateApplicationDto) {
    return this.sellersService.updateApplication(userId, dto);
  }

  @Patch("application/you")
  @ApiOperation({
    summary: "Disabled legacy combined draft save; submit the complete application instead",
    deprecated: true,
  })
  @ApiEnvelopeResponse(SellerApplicationDto)
  updateOnboarding(@CurrentUser("id") userId: string, @Body() dto: UpdateOnboardingDto) {
    return this.sellersService.updateOnboarding(userId, dto);
  }

  @Patch("application/personal")
  @ApiOperation({
    summary: "Disabled legacy personal-step draft save; submit the complete application instead",
    deprecated: true,
  })
  @ApiEnvelopeResponse(SellerApplicationDto)
  updatePersonal(@CurrentUser("id") userId: string, @Body() dto: UpdatePersonalStepDto) {
    return this.sellersService.updatePersonal(userId, dto);
  }

  @Patch("application/shop")
  @ApiOperation({
    summary: "Disabled legacy shop-step draft save; submit the complete application instead",
    deprecated: true,
  })
  @ApiEnvelopeResponse(SellerApplicationDto)
  updateShopStep(@CurrentUser("id") userId: string, @Body() dto: UpdateShopStepDto) {
    return this.sellersService.updateShopStep(userId, dto);
  }

  @Post("application/payout/acknowledge")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Disabled legacy payout acknowledgement; submit the complete application instead",
    deprecated: true,
  })
  @ApiEnvelopeResponse(SellerApplicationDto)
  acknowledgePayout(@CurrentUser("id") userId: string) {
    return this.sellersService.acknowledgePayoutStep(userId);
  }

  @Post("application/documents")
  @ApiOperation({
    summary: "Disabled legacy document attachment; include documents in the final submission",
    deprecated: true,
  })
  @ApiEnvelopeResponse(SellerDocumentDto, { status: 201 })
  addDocument(@CurrentUser("id") userId: string, @Body() dto: AddDocumentDto) {
    return this.sellersService.addDocument(userId, dto);
  }

  @Delete("application/documents/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Disabled legacy document removal; include documents in the final submission",
    deprecated: true,
  })
  @ApiNoContentResponse({ description: "Document removed" })
  async removeDocument(@CurrentUser("id") userId: string, @Param("id") id: string) {
    await this.sellersService.removeDocument(userId, id);
  }

  @Post("application/submit")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Atomically submit the complete seller application for admin review" })
  @ApiEnvelopeResponse(SellerApplicationDto)
  submit(
    @CurrentUser("id") userId: string,
    @Body() dto: SubmitSellerApplicationDto,
    @Req() request: Request,
  ) {
    return this.sellersService.submitApplication(userId, dto, getRequestMeta(request));
  }

  @Get("payout-accounts")
  @ApiOperation({ summary: "List payout accounts (masked)" })
  @ApiEnvelopeArrayResponse(SellerPayoutAccountDto)
  listPayoutAccounts(@CurrentUser("id") userId: string) {
    return this.sellersService.listPayoutAccounts(userId);
  }

  @Post("payout-accounts")
  @ApiOperation({ summary: "Add a payout account (number encrypted at rest)" })
  @ApiEnvelopeResponse(SellerPayoutAccountDto, { status: 201 })
  createPayoutAccount(@CurrentUser("id") userId: string, @Body() dto: CreatePayoutAccountDto) {
    return this.sellersService.createPayoutAccount(userId, dto);
  }

  @Delete("payout-accounts/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Remove a payout account" })
  @ApiNoContentResponse({ description: "Payout account removed" })
  async removePayoutAccount(@CurrentUser("id") userId: string, @Param("id") id: string) {
    await this.sellersService.removePayoutAccount(userId, id);
  }
}
