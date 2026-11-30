import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { Prisma } from "../../generated/prisma/client";
import { Role } from "../../generated/prisma/enums";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { WorkingDayService } from "./working-day.service";

class HolidayDto {
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  note?: string;

  @IsString()
  date!: string;
}

class CsvDto {
  @IsString()
  @MinLength(1)
  csv!: string;
}

@ApiTags("Admin: calendar")
@Roles(Role.ADMIN)
@Controller("admin/calendar")
export class CalendarController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workingDays: WorkingDayService,
    private readonly audit: AuditService,
  ) {}

  @Get("settings")
  @ApiOperation({ summary: "Working-day settings and holidays" })
  async settings() {
    const calendar = await this.workingDays.calendar();
    return {
      weeklyOffDays: calendar.weeklyOffDays,
      holidays: await this.prisma.holiday.findMany({ orderBy: { date: "asc" } }),
    };
  }

  @Post("holidays")
  @ApiOperation({ summary: "Add a government holiday" })
  async create(@CurrentUser("id") actorId: string, @Body() dto: HolidayDto) {
    const date = this.parseDate(dto.date);
    const row = await this.prisma.holiday
      .create({
        data: { date, name: dto.name.trim(), note: dto.note?.trim() || null },
      })
      .catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw AppException.conflict(ErrorCode.CONFLICT, "A holiday already exists on this date");
        }
        throw error;
      });
    await this.audit.record({
      actorId,
      action: "calendar.holiday.create",
      entityType: "Holiday",
      entityId: row.id,
      after: { date: dto.date, name: row.name },
    });
    return row;
  }

  @Patch("holidays/:id")
  @ApiOperation({ summary: "Edit a holiday" })
  async update(
    @CurrentUser("id") actorId: string,
    @Param("id") id: string,
    @Body() dto: HolidayDto,
  ) {
    const before = await this.prisma.holiday.findUnique({ where: { id } });
    if (!before) throw AppException.notFound(ErrorCode.NOT_FOUND, "Holiday not found");
    const row = await this.prisma.holiday.update({
      where: { id },
      data: {
        date: this.parseDate(dto.date),
        name: dto.name.trim(),
        note: dto.note?.trim() || null,
      },
    });
    await this.audit.record({
      actorId,
      action: "calendar.holiday.update",
      entityType: "Holiday",
      entityId: id,
      before: { date: before.date.toISOString(), name: before.name },
      after: { date: dto.date, name: row.name },
    });
    return row;
  }

  @Delete("holidays/:id")
  @ApiOperation({ summary: "Delete a holiday" })
  async remove(@CurrentUser("id") actorId: string, @Param("id") id: string) {
    const row = await this.prisma.holiday.findUnique({ where: { id } });
    if (!row) throw AppException.notFound(ErrorCode.NOT_FOUND, "Holiday not found");
    await this.prisma.holiday.delete({ where: { id } });
    await this.audit.record({
      actorId,
      action: "calendar.holiday.delete",
      entityType: "Holiday",
      entityId: id,
      before: { date: row.date.toISOString(), name: row.name },
    });
    return { deleted: true };
  }

  @Post("holidays/import/preview")
  @ApiOperation({ summary: "Preview a holiday CSV import" })
  previewImport(@Body() dto: CsvDto) {
    return this.parseCsv(dto.csv);
  }

  @Post("holidays/import")
  @ApiOperation({ summary: "Import holiday CSV rows" })
  async import(@CurrentUser("id") actorId: string, @Body() dto: CsvDto) {
    const preview = this.parseCsv(dto.csv);
    if (preview.errors.length > 0) return preview;
    for (const row of preview.rows) {
      await this.prisma.holiday.upsert({
        where: { date: this.parseDate(row.date) },
        update: { name: row.name, note: row.note || null },
        create: {
          date: this.parseDate(row.date),
          name: row.name,
          note: row.note || null,
        },
      });
    }
    await this.audit.record({
      actorId,
      action: "calendar.holiday.import",
      entityType: "Holiday",
      entityId: "csv",
      after: { imported: preview.rows.length },
    });
    return { imported: preview.rows.length, rows: preview.rows, errors: [] };
  }

  private parseDate(value: string): Date {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Holiday date must be YYYY-MM-DD");
    }
    const date = new Date(`${value}T00:00:00.000Z`);
    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value
    ) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Invalid holiday date");
    }
    return date;
  }

  private parseCsv(csv: string) {
    const lines = csv.split(/\r?\n/).filter((line) => line.trim().length > 0);
    const rows: { date: string; name: string; note: string }[] = [];
    const errors: { line: number; message: string }[] = [];
    const seen = new Set<string>();
    lines.forEach((line, index) => {
      if (index === 0 && /^date\s*,/i.test(line)) return;
      const cells = line.split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
      const [date, name, note = ""] = cells;
      if (!date || !name) {
        errors.push({ line: index + 1, message: "date (YYYY-MM-DD) and name are required" });
        return;
      }
      try {
        this.parseDate(date);
      } catch {
        errors.push({ line: index + 1, message: "invalid date" });
        return;
      }
      if (seen.has(date)) {
        errors.push({ line: index + 1, message: "duplicate date" });
        return;
      }
      seen.add(date);
      rows.push({ date, name, note });
    });
    return { rows, errors };
  }
}
