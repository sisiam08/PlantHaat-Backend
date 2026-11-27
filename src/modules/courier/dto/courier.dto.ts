import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class SaveCourierConnectionDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  apiKey!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  secretKey!: string;
}

export class SavePickupDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  pickupAddressId!: string;

  @ApiProperty({ example: "01712345678" })
  @IsString()
  @MaxLength(20)
  pickupContactNumber!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  pickupAddressText!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  defaultNote?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  pickupThanaId?: string | null;
}

export class ResolveCourierIssueDto {
  @ApiProperty({ enum: ["RESOLVED", "DISMISSED"] })
  @IsIn(["RESOLVED", "DISMISSED"])
  status!: "RESOLVED" | "DISMISSED";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ResolvePartialDeliveryDto {
  @ApiProperty({ enum: ["DELIVERED", "FAILED"] })
  @IsIn(["DELIVERED", "FAILED"])
  outcome!: "DELIVERED" | "FAILED";

  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  note!: string;
}

export class CourierPayoutQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  connectionId?: string;

  @ApiPropertyOptional({ enum: ["matched", "unmatched"] })
  @IsOptional()
  @IsIn(["matched", "unmatched"])
  match?: "matched" | "unmatched";
}

export class VarianceQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  shopId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lane?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  origin?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  destination?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  quoteSource?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class AdminCourierQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  type?: string;
}


