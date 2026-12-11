import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";

import {
  CareDifficulty,
  LightRequirement,
  WateringFrequency,
} from "../../../generated/prisma/enums";
import { AggregateImageDto, AggregateVariantDto } from "./product-aggregate.dto";

export class CreateProductDto {
  @ApiProperty()
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ example: "Monstera Deliciosa" })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional({ example: "মনস্টেরা" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  nameBn?: string;

  @ApiPropertyOptional({ example: "Monstera deliciosa" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  scientificName?: string;

  @ApiPropertyOptional({ example: "A popular tropical houseplant." })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  careInstructions?: string;

  @ApiPropertyOptional({ enum: LightRequirement })
  @IsOptional()
  @IsEnum(LightRequirement)
  lightRequirement?: LightRequirement;

  @ApiPropertyOptional({ enum: WateringFrequency })
  @IsOptional()
  @IsEnum(WateringFrequency)
  wateringFrequency?: WateringFrequency;

  @ApiPropertyOptional({ enum: CareDifficulty })
  @IsOptional()
  @IsEnum(CareDifficulty)
  careDifficulty?: CareDifficulty;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isIndoor?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPetSafe?: boolean;

  @ApiPropertyOptional({ example: 120 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  matureHeightCm?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  careDetails?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      "Kind-specific product fields from GET /product-kinds; validated against the category's kind",
    type: Object,
  })
  @IsOptional()
  @IsObject()
  attributes?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: 1.2,
    description: "Packed weight incl. pot and packaging, in kg",
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(600)
  weightKg?: number;

  @ApiPropertyOptional({
    example: 10,
    description: "Quantity after which the extra charge applies",
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  extraChargeAfterQty?: number;

  @ApiPropertyOptional({
    example: 10,
    description: "Whole-taka extra charge per additional unit",
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  extraChargePerUnit?: number;

  @ApiPropertyOptional({
    type: [AggregateVariantDto],
    description:
      "Ordered variants saved atomically with the product. Sending this array (or images) turns the save into the full aggregate editor contract.",
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AggregateVariantDto)
  variants?: AggregateVariantDto[];

  @ApiPropertyOptional({
    type: [AggregateImageDto],
    description: "Ordered images saved atomically with the product; the first is the cover.",
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AggregateImageDto)
  images?: AggregateImageDto[];
}
