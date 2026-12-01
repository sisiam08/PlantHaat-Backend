import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class ProductKindConditionDto {
  @ApiProperty() field!: string;
  @ApiProperty({ oneOf: [{ type: "string" }, { type: "boolean" }] })
  equals!: string | boolean;
}

export class ProductKindFieldDto {
  @ApiProperty() key!: string;
  @ApiProperty({
    enum: ["text", "textarea", "number", "select", "multiselect", "boolean", "date", "colour"],
  })
  type!: string;
  @ApiProperty({ enum: ["product", "variant"] }) scope!: string;
  @ApiProperty({ required: false }) required?: boolean;
  @ApiPropertyOptional({ type: [String] }) options?: string[];
  @ApiPropertyOptional({ enum: ["length", "weight", "volume", "pack"] }) unit?: string;
  @ApiPropertyOptional() maxLength?: number;
  @ApiPropertyOptional() min?: number;
  @ApiPropertyOptional() max?: number;
  @ApiPropertyOptional({ type: ProductKindConditionDto }) when?: ProductKindConditionDto;
  @ApiPropertyOptional({
    description: "Legacy Product column mirrored for plants",
  })
  legacyColumn?: string;
  @ApiPropertyOptional() helpKey?: string;
}

export class ProductKindDefinitionDto {
  @ApiProperty({ enum: ["PLANT", "SEED", "CONTAINER", "SOIL", "FERTILIZER", "TOOL", "GENERIC"] })
  kind!: string;
  @ApiProperty({ description: "Show the plant care guide instead of a Specifications table" })
  careGuide!: boolean;
  @ApiProperty({ type: [ProductKindFieldDto] }) fields!: ProductKindFieldDto[];
}

export class ProductKindsResponseDto {
  @ApiProperty({ type: [ProductKindDefinitionDto] })
  kinds!: ProductKindDefinitionDto[];
}
