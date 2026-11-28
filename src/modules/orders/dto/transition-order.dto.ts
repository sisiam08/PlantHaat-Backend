import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from "class-validator";

import { OrderStatus } from "../../../generated/prisma/enums";

export class ManualCourierFieldsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  courierName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  trackingCode?: string;

  @ApiPropertyOptional({ description: "HTTPS tracking link only" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsUrl({ protocols: ["https"], require_protocol: true, disallow_auth: true })
  trackingUrl?: string;

  @ApiPropertyOptional({ description: "Expected delivery date (not in the past)" })
  @IsOptional()
  @IsISO8601()
  expectedDeliveryDate?: string;
}

export class TransitionOrderDto extends ManualCourierFieldsDto {
  @ApiProperty({ enum: OrderStatus })
  @IsEnum(OrderStatus)
  status!: OrderStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({ description: "Optional seller note recorded when marking DELIVERED" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  deliveryNote?: string;

  @ApiPropertyOptional({ type: [String], maxItems: 3, description: "Delivery proof image URLs (1-3)" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  deliveryProofUrls?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  estimatedDeliveryFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  estimatedDeliveryTo?: string;

  @ApiPropertyOptional({ description: "Restock on cancellation (default false)" })
  @IsOptional()
  @IsBoolean()
  restock?: boolean;
}
