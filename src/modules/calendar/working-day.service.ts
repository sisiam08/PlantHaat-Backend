import { Injectable } from "@nestjs/common";

import {
  addWorkingDays,
  dhakaDateKey,
  parseWeeklyOffDays,
  type WorkingCalendar,
} from "../../common/utils/working-days";
import { PrismaService } from "../../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";

@Injectable()
export class WorkingDayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async calendar(): Promise<WorkingCalendar> {
    const [weeklyOff, holidays] = await Promise.all([
      this.settings.get<string>("calendar.weeklyOffDays"),
      this.prisma.holiday.findMany({ select: { date: true } }),
    ]);
    return {
      weeklyOffDays: parseWeeklyOffDays(weeklyOff),
      holidays: new Set(holidays.map((row) => dhakaDateKey(row.date))),
    };
  }

  async addWorkingDays(date: Date, days: number): Promise<Date> {
    return addWorkingDays(date, days, await this.calendar());
  }

  async requestDeadlines(requestedAt: Date): Promise<{ callDueBy: Date; payAfterConfirmDays: number }> {
    const [calendar, confirmDays, payAfterConfirmDays] = await Promise.all([
      this.calendar(),
      this.settings.getNumber("refund.confirmCallWorkingDays"),
      this.settings.getNumber("refund.payAfterConfirmWorkingDays"),
    ]);
    return {
      callDueBy: addWorkingDays(requestedAt, confirmDays, calendar),
      payAfterConfirmDays,
    };
  }

  async payDueDate(confirmedAt: Date): Promise<Date> {
    const [calendar, days] = await Promise.all([
      this.calendar(),
      this.settings.getNumber("refund.payAfterConfirmWorkingDays"),
    ]);
    return addWorkingDays(confirmedAt, days, calendar);
  }
}
