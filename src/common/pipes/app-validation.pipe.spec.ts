import { IsOptional, IsString } from "class-validator";

import { AppValidationPipe } from "./app-validation.pipe";

class OptionalBody {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  note?: string | null;
}

describe("AppValidationPipe", () => {
  const pipe = new AppValidationPipe({ transform: true });

  it("turns empty optional body strings into null", async () => {
    const value = (await pipe.transform(
      { name: "Plant", note: "" },
      { type: "body", metatype: OptionalBody, data: "" },
    )) as OptionalBody;
    expect(value.name).toBe("Plant");
    expect(value.note).toBeNull();
  });

  it("still rejects an empty required string", async () => {
    await expect(
      pipe.transform(
        { name: "", note: "" },
        { type: "body", metatype: OptionalBody, data: "" },
      ),
    ).rejects.toBeTruthy();
  });

  it("keeps empty query values untouched", async () => {
    const value = await pipe.transform(
      { q: "" },
      { type: "query", metatype: Object, data: "" },
    );
    expect(value).toEqual({ q: "" });
  });
});
