import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsString, Max, MaxLength, Min, MinLength } from "class-validator";

export class DuesGraceDto {
  @ApiProperty({ example: 3, minimum: 1, maximum: 30 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  days!: number;

  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  reason!: string;
}
