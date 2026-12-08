import { jest } from "@jest/globals";
import { HttpStatus, type ArgumentsHost } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";

import type { AppConfigService } from "../../config/app-config.service";
import { AppException } from "../errors/app.exception";
import { ErrorCode } from "../errors/error-codes";
import { Prisma } from "../../generated/prisma/client";
import { AllExceptionsFilter } from "./all-exceptions.filter";

const CLIENT_VERSION = "7.10.0";

function createHost() {
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));
  const response = { setHeader: jest.fn(), status } as unknown as Response;
  const request = {
    method: "GET",
    url: "/api/v1/test",
    headers: {},
  } as unknown as Request;
  const host = {
    switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

function filter(): AllExceptionsFilter {
  return new AllExceptionsFilter({ isProduction: true } as unknown as AppConfigService);
}

function knownError(code: string, meta?: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError("Database error", {
    code,
    clientVersion: CLIENT_VERSION,
    meta,
  });
}

describe("AllExceptionsFilter Prisma mapping", () => {
  it("returns a generic 500 for an unknown Prisma error without leaking metadata", () => {
    const { host, status, json } = createHost();
    filter().catch(
      knownError("P2022", {
        modelName: "SellerProfile",
        column: "payoutAcknowledgedAt",
      }),
      host,
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const body = json.mock.calls[0][0] as {
      error: { code: string; message: string; details?: unknown };
    };
    expect(body.error).toEqual({
      code: "INTERNAL_ERROR",
      message: "Internal server error",
    });
    expect(JSON.stringify(body)).not.toContain("SellerProfile");
    expect(JSON.stringify(body)).not.toContain("payoutAcknowledgedAt");
  });

  it("keeps the unique-constraint mapping but drops Prisma metadata", () => {
    const { host, status, json } = createHost();
    filter().catch(knownError("P2002", { target: ["email"] }), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    const body = json.mock.calls[0][0] as {
      error: { code: string; message: string; details?: unknown };
    };
    expect(body.error).toEqual({
      code: "CONFLICT",
      message: "A record with the same unique value already exists",
    });
    expect(body.error).not.toHaveProperty("details");
    expect(JSON.stringify(body)).not.toContain("email");
  });

  it("keeps the foreign-key mapping but drops Prisma metadata", () => {
    const { host, status, json } = createHost();
    filter().catch(knownError("P2003", { field_name: "sellerProfileId" }), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const body = json.mock.calls[0][0] as {
      error: { code: string; message: string; details?: unknown };
    };
    expect(body.error).toEqual({
      code: "BAD_REQUEST",
      message: "Invalid reference to a related record",
    });
    expect(body.error).not.toHaveProperty("details");
    expect(JSON.stringify(body)).not.toContain("sellerProfileId");
  });

  it("keeps the not-found mapping", () => {
    const { host, status, json } = createHost();
    filter().catch(knownError("P2025"), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    const body = json.mock.calls[0][0] as { error: { code: string } };
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("returns a generic 500 for a Prisma validation error", () => {
    const { host, status, json } = createHost();
    filter().catch(
      new Prisma.PrismaClientValidationError("Invalid prisma.sellerProfile.findUnique() invocation", {
        clientVersion: CLIENT_VERSION,
      }),
      host,
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const body = json.mock.calls[0][0] as {
      error: { code: string; message: string; details?: unknown };
    };
    expect(body.error).toEqual({
      code: "INTERNAL_ERROR",
      message: "Internal server error",
    });
    expect(JSON.stringify(body)).not.toContain("findUnique");
  });

  it("preserves application exceptions", () => {
    const { host, status, json } = createHost();
    filter().catch(AppException.notFound(ErrorCode.ORDER_NOT_FOUND, "Order not found"), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    const body = json.mock.calls[0][0] as {
      error: { code: string; message: string; details?: unknown };
    };
    expect(body.error).toEqual({
      code: ErrorCode.ORDER_NOT_FOUND,
      message: "Order not found",
    });
  });

  it("maps Zod errors to a validation failure", () => {
    const { host, status, json } = createHost();
    const result = z.object({ name: z.string().min(2) }).safeParse({ name: "" });
    if (result.success) throw new Error("Expected validation to fail");

    filter().catch(result.error, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const body = json.mock.calls[0][0] as {
      error: { code: string; message: string; details?: unknown };
    };
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(body.error.message).toBe("Validation failed");
    expect(body.error.details).toEqual([
      expect.objectContaining({ path: "name", message: expect.any(String) }),
    ]);
  });
});
