import { ApiProperty } from "@nestjs/swagger";
import { IsArray, IsString, ArrayMaxSize, MaxLength } from "class-validator";

export class DiscardDraftsDto {
  @ApiProperty({ type: [String], description: "Uploaded URLs that were never attached" })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  urls!: string[];
}
