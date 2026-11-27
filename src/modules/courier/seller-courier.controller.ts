import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";

import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import { Role } from "../../generated/prisma/enums";
import { CourierConnectionService } from "./courier-connection.service";
import { SaveCourierConnectionDto, SavePickupDto } from "./dto/courier.dto";

@ApiTags("Seller courier")
@Roles(Role.SELLER)
@Throttle({ default: { limit: 5, ttl: 60_000 } })
@Controller("seller/courier")
export class SellerCourierController {
  constructor(private readonly connections: CourierConnectionService) {}

  @Get()
  @ApiOperation({ summary: "Courier connection status and pickup details" })
  status(@CurrentUser("id") userId: string) {
    return this.connections.statusForSeller(userId);
  }

  @Put("connection")
  @ApiOperation({ summary: "Verify and save Steadfast API credentials" })
  save(
    @CurrentUser("id") userId: string,
    @Body() dto: SaveCourierConnectionDto,
  ) {
    return this.connections.save(userId, dto);
  }

  @Post("test")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Re-verify the saved credentials once" })
  test(@CurrentUser("id") userId: string) {
    return this.connections.test(userId);
  }

  @Put("pickup")
  @ApiOperation({ summary: "Save Steadfast pickup address details" })
  pickup(@CurrentUser("id") userId: string, @Body() dto: SavePickupDto) {
    return this.connections.updatePickup(userId, dto);
  }

  @Post("webhook/rotate-token")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Rotate the webhook token; the old token stops working" })
  rotate(@CurrentUser("id") userId: string) {
    return this.connections.rotateWebhookToken(userId);
  }

  @Delete("connection")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Disconnect Steadfast and wipe the saved secrets" })
  disconnect(@CurrentUser("id") userId: string) {
    return this.connections.disconnect(userId);
  }
}
