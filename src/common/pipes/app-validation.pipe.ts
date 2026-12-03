import { ValidationPipe, type ArgumentMetadata } from "@nestjs/common";

function nullEmptyStrings(value: unknown): unknown {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === "") {
        (value as Record<string, unknown>)[key] = null;
      } else {
        nullEmptyStrings(entry);
      }
    }
  }
  return value;
}

/**
 * Optional body fields submitted as "" are treated as null so "leave it empty"
 * never turns into a stored empty string or a validation rejection. Required
 * fields still fail because null is not a valid string/number/enum. Query
 * strings keep their existing semantics (an empty query means "no filter").
 */
export class AppValidationPipe extends ValidationPipe {
  override async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    const transformed =
      metadata.type === "body" && value && typeof value === "object"
        ? nullEmptyStrings(value)
        : value;
    return super.transform(transformed, metadata);
  }
}
