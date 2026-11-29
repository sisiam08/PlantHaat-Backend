import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";

export class CreateCourierClaimDto {
  @IsUUID()
  shopOrderId!: string;

  @IsIn(["LOST", "DAMAGED", "OTHER"])
  type!: "LOST" | "DAMAGED" | "OTHER";

  @IsString()
  claimedAmount!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  adminNote?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  sellerNote?: string;
}

export class UpdateCourierClaimDto {
  @IsOptional()
  @IsIn(["LOST", "DAMAGED", "OTHER"])
  type?: "LOST" | "DAMAGED" | "OTHER";

  @IsOptional()
  @IsIn(["OPEN", "SUBMITTED", "SETTLED", "REJECTED"])
  status?: "OPEN" | "SUBMITTED" | "SETTLED" | "REJECTED";

  @IsOptional()
  @IsString()
  claimedAmount?: string;

  @IsOptional()
  @IsString()
  recoveredAmount?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  adminNote?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  sellerNote?: string;
}

export class QueryCourierClaimsDto {
  @IsOptional()
  @IsIn(["OPEN", "SUBMITTED", "SETTLED", "REJECTED"])
  status?: "OPEN" | "SUBMITTED" | "SETTLED" | "REJECTED";

  @IsOptional()
  @IsIn(["LOST", "DAMAGED", "OTHER"])
  type?: "LOST" | "DAMAGED" | "OTHER";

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
