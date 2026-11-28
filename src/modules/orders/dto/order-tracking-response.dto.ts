import { ApiProperty } from "@nestjs/swagger";

export class OrderTrackingHistoryDto {
  @ApiProperty() id!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: String, format: "date-time" }) at!: string;
}

export class OrderTrackingEventDto {
  @ApiProperty() id!: string;
  @ApiProperty() text!: string;
  @ApiProperty({ type: String, format: "date-time" }) at!: string;
}

export class OrderTrackingCourierDto {
  @ApiProperty() connected!: boolean;
  @ApiProperty({ nullable: true, type: String }) provider!: string | null;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
  @ApiProperty({ nullable: true, type: String }) trackingCode!: string | null;
  @ApiProperty({ nullable: true, type: String }) trackingUrl!: string | null;
  @ApiProperty({ nullable: true, type: String }) status!: string | null;
  @ApiProperty({ nullable: true, type: String, format: "date-time" })
  statusAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: "date-time" })
  bookedAt!: string | null;
}

export class OrderTrackingDto {
  @ApiProperty() shopOrderId!: string;
  @ApiProperty() shopOrderNumber!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: String, format: "date-time" }) placedAt!: string;
  @ApiProperty({ type: [OrderTrackingHistoryDto] })
  history!: OrderTrackingHistoryDto[];
  @ApiProperty({ nullable: true, type: String, format: "date-time" })
  expectedDeliveryFrom!: string | null;
  @ApiProperty({ nullable: true, type: String, format: "date-time" })
  expectedDeliveryTo!: string | null;
  @ApiProperty({ type: OrderTrackingCourierDto }) courier!: OrderTrackingCourierDto;
  @ApiProperty({ type: [OrderTrackingEventDto] }) events!: OrderTrackingEventDto[];
  @ApiProperty({ nullable: true, type: String, format: "date-time" })
  latestEventAt!: string | null;
  @ApiProperty() canRefresh!: boolean;
  @ApiProperty({ nullable: true, type: String, format: "date-time" })
  nextRefreshAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: "date-time" })
  refreshedAt!: string | null;
  @ApiProperty() stale!: boolean;
  @ApiProperty({ nullable: true, type: String }) staleReason!: string | null;
  @ApiProperty({ type: Object }) meta!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
