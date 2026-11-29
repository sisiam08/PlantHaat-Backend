import { Global, Module } from "@nestjs/common";

import { CalendarController } from "./calendar.controller";
import { WorkingDayService } from "./working-day.service";

@Global()
@Module({
  controllers: [CalendarController],
  providers: [WorkingDayService],
  exports: [WorkingDayService],
})
export class CalendarModule {}
