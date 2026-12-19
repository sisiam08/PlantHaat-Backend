import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";

import { BD_PHONE_REGEX } from "../../auth/dto/register.dto";
import {
  PayoutMethod,
  SellerDocumentType,
  SellerType,
} from "../../../generated/prisma/enums";

export class SubmitSellerPersonalDto {
  @ApiProperty({ example: "Rahim Uddin" })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName!: string;

  @ApiProperty({ enum: SellerType })
  @IsEnum(SellerType)
  sellerType!: SellerType;

  @ApiProperty({ example: "01712345678" })
  @IsString()
  @Matches(BD_PHONE_REGEX, { message: "contactPhone must be a valid Bangladeshi mobile number" })
  contactPhone!: string;

  @ApiProperty({ example: "House 12, Mirpur, Dhaka" })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  businessAddress!: string;

  @ApiPropertyOptional({ example: "TRAD/12345" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  tradeLicenseNo?: string;
}

export class SubmitSellerShopDto {
  @ApiProperty({ example: "Green Valley Nursery" })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  shopName!: string;

  @ApiProperty({ example: "01712345678" })
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  shopPhone!: string;

  @ApiPropertyOptional({ example: "We grow seasonal plants in Sylhet." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  shopDescription?: string;

  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pickupDistrictId!: number;

  @ApiPropertyOptional({ description: "Required when the pickup district is Dhaka" })
  @IsOptional()
  @IsUUID()
  pickupThanaId?: string;

  @ApiProperty({ example: "Zindabazar, Sylhet" })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  shopAddress!: string;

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
  latitude?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number | null;
}

export class SubmitSellerDocumentDto {
  @ApiProperty({ enum: SellerDocumentType })
  @IsEnum(SellerDocumentType)
  type!: SellerDocumentType;

  @ApiProperty({ description: "Key returned by POST /uploads/documents" })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  fileKey!: string;
}

export class SubmitSellerPayoutAccountDto {
  @ApiProperty({ enum: PayoutMethod })
  @IsEnum(PayoutMethod)
  method!: PayoutMethod;

  @ApiProperty({ example: "Green Valley Nursery" })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  accountName!: string;

  @ApiProperty({ example: "01712345678" })
  @IsString()
  @MinLength(4)
  @MaxLength(40)
  accountNumber!: string;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

/** One atomic payload for final seller application submission. */
export class SubmitSellerApplicationDto {
  @ApiProperty({ type: SubmitSellerPersonalDto })
  @ValidateNested()
  @Type(() => SubmitSellerPersonalDto)
  personal!: SubmitSellerPersonalDto;

  @ApiProperty({ type: SubmitSellerShopDto })
  @ValidateNested()
  @Type(() => SubmitSellerShopDto)
  shop!: SubmitSellerShopDto;

  @ApiProperty({ type: [SubmitSellerDocumentDto] })
  @IsArray()
  @ArrayMinSize(2)
  @ValidateNested({ each: true })
  @Type(() => SubmitSellerDocumentDto)
  documents!: SubmitSellerDocumentDto[];

  @ApiPropertyOptional({ type: [SubmitSellerPayoutAccountDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubmitSellerPayoutAccountDto)
  payoutAccounts?: SubmitSellerPayoutAccountDto[];
}
