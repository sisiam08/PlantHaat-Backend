import { ApiPropertyOptional } from "@nestjs/swagger";
import { PartialType } from "@nestjs/swagger";
import { IsOptional, IsString } from "class-validator";

import { CreateProductDto } from "./create-product.dto";

export class UpdateProductDto extends PartialType(CreateProductDto) {
  @ApiPropertyOptional({
    description:
      "The product's updatedAt from the last read. A different value means another tab saved first and the API returns 409 PRODUCT_CHANGED.",
  })
  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string;
}
