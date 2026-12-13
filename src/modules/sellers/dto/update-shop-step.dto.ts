import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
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

/** Step 2: the public shop and its pickup address. */
export class UpdateShopStepDto {
  @ApiPropertyOptional({ example: "Green Valley Nursery" })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  shopName?: string;

  @ApiPropertyOptional({ example: "01712345678" })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  shopPhone?: string;

  @ApiPropertyOptional({ example: "We grow seasonal plants in Sylhet." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  shopDescription?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pickupDistrictId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  pickupThanaId?: string;

  @ApiPropertyOptional({ example: "Zindabazar, Sylhet" })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  shopAddress?: string;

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

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;
}
