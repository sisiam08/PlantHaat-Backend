import {
  addWorkingDays,
  dhakaDateKey,
  parseWeeklyOffDays,
} from "./working-days";

const calendar = (holidays: string[] = []) => ({
  weeklyOffDays: [5, 6],
  holidays: new Set(holidays),
});

describe("working-days", () => {
  it("skips Friday and Saturday and returns end of the target day", () => {
    const result = addWorkingDays(
      new Date("2026-11-26T10:00:00+06:00"),
      4,
      calendar(),
    );
    expect(dhakaDateKey(result)).toBe("2026-12-02");
    expect(result.toISOString()).toBe("2026-12-02T17:59:59.999Z");
  });

  it("skips configured government holidays", () => {
    const result = addWorkingDays(
      new Date("2026-11-29T10:00:00+06:00"),
      1,
      calendar(["2026-11-30"]),
    );
    expect(dhakaDateKey(result)).toBe("2026-12-01");
  });

  it("starts counting from the next working day", () => {
    const result = addWorkingDays(
      new Date("2026-11-27T10:00:00+06:00"),
      1,
      calendar(),
    );
    expect(dhakaDateKey(result)).toBe("2026-11-29");
  });

  it("skips a holiday stored as a UTC-midnight date", () => {
    const result = addWorkingDays(
      new Date("2026-12-15T10:00:00+06:00"),
      1,
      calendar(["2026-12-16"]),
    );
    expect(dhakaDateKey(result)).toBe("2026-12-17");
  });

  it("parses and normalizes weekly off days", () => {
    expect(parseWeeklyOffDays("5, 6,5, 9, x")).toEqual([5, 6]);
  });
});
