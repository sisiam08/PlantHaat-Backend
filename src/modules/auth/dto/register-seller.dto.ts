import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsEnum, IsOptional, IsString, Matches, MaxLength } from "class-validator";

import { SellerType } from "../../../generated/prisma/enums";
import { BD_PHONE_REGEX, RegisterDto } from "./register.dto";

export class RegisterSellerDto extends RegisterDto {
  @ApiProperty({ example: "01712345678" })
  @IsString()
  @Matches(BD_PHONE_REGEX, { message: "contactPhone must be a valid Bangladeshi mobile number" })
  contactPhone!: string;

  @ApiPropertyOptional({ enum: SellerType, default: SellerType.NURSERY })
  @IsOptional()
  @IsEnum(SellerType)
  sellerType?: SellerType;

  @ApiPropertyOptional({ example: "Shop 12, Mirpur, Dhaka" })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  businessAddress?: string;
}
