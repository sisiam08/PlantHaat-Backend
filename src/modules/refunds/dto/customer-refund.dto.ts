import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";

export const CUSTOMER_REFUND_REASONS = [
  "DAMAGED",
  "WRONG_ITEM",
  "NOT_AS_DESCRIBED",
  "NOT_RECEIVED",
  "CHANGED_MIND",
  "OTHER",
] as const;

export type CustomerRefundReason = (typeof CUSTOMER_REFUND_REASONS)[number];

export class CreateCustomerRefundDto {
  @IsUUID()
  shopOrderId!: string;

  @IsOptional()
  @IsUUID()
  orderItemId?: string;

  @IsIn(CUSTOMER_REFUND_REASONS)
  reasonCode!: CustomerRefundReason;

  @IsString()
  @MaxLength(1000)
  reasonText!: string;
}

export class QueryCustomerRefundDto {
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsOptional()
  @IsUUID()
  shopOrderId?: string;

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
