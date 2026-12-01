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
  @MaxLength(200_000)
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
        data: { date, name: this.holidayName(dto.name), note: dto.note?.trim() || null },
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
        name: this.holidayName(dto.name),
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
  async previewImport(@Body() dto: CsvDto) {
    const parsed = this.parseCsv(dto.csv);
    const dates = parsed.rows.map((row) => this.parseDate(row.date));
    const existing = await this.prisma.holiday.findMany({
      where: { date: { in: dates } },
      select: { date: true, name: true, note: true },
    });
    const byDate = new Map(
      existing.map((row) => [row.date.toISOString().slice(0, 10), row]),
    );
    const rows = parsed.rows.map((row) => {
      const before = byDate.get(row.date);
      return {
        ...row,
        action: before ? "update" : "create",
        existing: before ? { name: before.name, note: before.note } : null,
        changes: before
          ? {
              name: before.name !== row.name,
              note: (before.note ?? "") !== row.note,
            }
          : { name: true, note: Boolean(row.note) },
      };
    });
    return { rows, errors: parsed.errors };
  }

  @Post("holidays/import")
  @ApiOperation({ summary: "Import holiday CSV rows" })
  async import(@CurrentUser("id") actorId: string, @Body() dto: CsvDto) {
    const preview = await this.previewImport(dto);
    if (preview.errors.length > 0) return preview;
    await this.prisma.$transaction(
      preview.rows.map((row) =>
        this.prisma.holiday.upsert({
          where: { date: this.parseDate(row.date) },
          update: { name: row.name, note: row.note || null },
          create: {
            date: this.parseDate(row.date),
            name: row.name,
            note: row.note || null,
          },
        }),
      ),
    );
    await this.audit.record({
      actorId,
      action: "calendar.holiday.import",
      entityType: "Holiday",
      entityId: "csv",
      after: { imported: preview.rows.length },
    });
    return { imported: preview.rows.length, rows: preview.rows, errors: [] };
  }

  private holidayName(value: string): string {
    const name = value.trim();
    if (!name) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Holiday name is required");
    }
    if (name.length > 50) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        "Holiday name cannot exceed 50 characters",
      );
    }
    return name;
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
    const input = csv.replace(/^\uFEFF/, "");
    if (Buffer.byteLength(input, "utf8") > 200_000) {
      return { rows: [], errors: [{ line: 0, message: "CSV is too large" }] };
    }
    const records: { fields: string[]; line: number }[] = [];
    let fields: string[] = [];
    let field = "";
    let quoted = false;
    let line = 1;
    let recordLine = 1;
    const pushField = () => {
      fields.push(field.trim());
      field = "";
    };
    const pushRecord = () => {
      pushField();
      if (fields.some((value) => value.length > 0)) {
        records.push({ fields, line: recordLine });
      }
      fields = [];
      recordLine = line;
    };
    for (let index = 0; index < input.length; index += 1) {
      const char = input[index];
      if (quoted) {
        if (char === '"') {
          if (input[index + 1] === '"') {
            field += '"';
            index += 1;
          } else {
            quoted = false;
          }
        } else {
          field += char;
          if (char === "\n") line += 1;
        }
        continue;
      }
      if (char === '"' && field.length === 0) {
        quoted = true;
      } else if (char === ",") {
        pushField();
      } else if (char === "\n") {
        pushRecord();
        line += 1;
        recordLine = line;
      } else if (char === "\r") {
        if (input[index + 1] === "\n") index += 1;
        pushRecord();
        line += 1;
        recordLine = line;
      } else {
        field += char;
      }
    }
    if (quoted) {
      return {
        rows: [],
        errors: [{ line: recordLine, message: "unterminated quoted field" }],
      };
    }
    pushRecord();

    const rows: { date: string; name: string; note: string }[] = [];
    const errors: { line: number; message: string }[] = [];
    const seen = new Set<string>();
    let start = 0;
    if (
      records[0]?.fields[0]?.toLowerCase() === "date" &&
      records[0]?.fields[1]?.toLowerCase() === "name"
    ) {
      start = 1;
    }
    for (let index = start; index < records.length; index += 1) {
      if (rows.length >= 1000) {
        errors.push({ line: records[index].line, message: "too many rows (maximum 1000)" });
        break;
      }
      const record = records[index];
      const [date = "", name = "", note = ""] = record.fields;
      if (!date || !name) {
        errors.push({ line: record.line, message: "date (YYYY-MM-DD) and name are required" });
        continue;
      }
      try {
        this.parseDate(date);
      } catch {
        errors.push({ line: record.line, message: "invalid date" });
        continue;
      }
      if (seen.has(date)) {
        errors.push({ line: record.line, message: "duplicate date" });
        continue;
      }
      seen.add(date);
      rows.push({ date, name, note });
    }
    return { rows, errors };
  }
}
