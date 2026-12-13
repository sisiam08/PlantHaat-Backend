import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class UpdateShopDto {
  @ApiPropertyOptional({ example: "Green Valley Nursery" })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  logoUrl?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  bannerUrl?: string | null;

  @ApiPropertyOptional({ example: "01712345678" })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @ApiPropertyOptional({ example: "Dhaka" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  district?: string;

  @ApiPropertyOptional({ description: "Pickup district id (steers the courier quote)" })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pickupDistrictId?: number;

  @ApiPropertyOptional({ description: "Pickup thana id; required for Dhaka-district shops" })
  @IsOptional()
  @IsUUID()
  pickupThanaId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;

  @ApiPropertyOptional({ example: 23.8103 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional({ example: 90.4125 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiPropertyOptional({ default: true, description: "Shop accepts cash on delivery" })
  @IsOptional()
  @IsBoolean()
  acceptsCod?: boolean;

  @ApiPropertyOptional({ default: true, description: "Shop accepts advance payment" })
  @IsOptional()
  @IsBoolean()
  acceptsAdvance?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  freeDeliveryEnabled?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 1500,
    description: "Seller-funded free delivery above this order amount",
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  freeDeliveryAbove?: number | null;
}


