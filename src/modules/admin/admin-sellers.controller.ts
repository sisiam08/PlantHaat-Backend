import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import type { Request } from "express";

import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { AppConfigService } from "../../config/app-config.service";
import { MAX_DOCUMENT_BYTES } from "../uploads/document.util";
import {
  ApiEnvelopeResponse,
  ApiPaginatedResponse,
} from "../../common/swagger/api-response.decorators";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { getRequestMeta } from "../../common/utils/request-meta";
import { Role } from "../../generated/prisma/enums";
import {
  AdminSellerDetailDto,
  AdminSellerListItemDto,
  BulkCancelResultDto,
} from "./dto/admin-response.dto";
import { AdminSellersService } from "./admin-sellers.service";
import { BulkCancelOrdersDto } from "./dto/bulk-cancel-orders.dto";
import { QuerySellersDto } from "./dto/query-sellers.dto";
import { RejectSellerDto } from "./dto/reject-seller.dto";
import { SuspendDto } from "./dto/suspend.dto";

const DOCUMENT_FETCH_TIMEOUT_MS = 15_000;
const MAX_DOCUMENT_REDIRECTS = 3;
const ALLOWED_DOCUMENT_CONTENT_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);
const CLOUDINARY_DOCUMENT_HOSTS = new Set([
  "api.cloudinary.com",
  "res.cloudinary.com",
]);

@ApiTags("Admin: sellers")
@Roles(Role.ADMIN)
@Controller("admin/sellers")
export class AdminSellersController {
  constructor(
    private readonly adminSellers: AdminSellersService,
    private readonly config: AppConfigService,
  ) {}

  @Get()
  @ApiOperation({ summary: "List seller applications" })
  @ApiPaginatedResponse(AdminSellerListItemDto)
  list(@Query() query: QuerySellersDto) {
    return this.adminSellers.list(query);
  }

  @Get(":id")
  @ApiOperation({ summary: "Get a seller application with documents and payout accounts" })
  @ApiEnvelopeResponse(AdminSellerDetailDto)
  get(@Param("id") id: string) {
    return this.adminSellers.get(id);
  }

  @Post(":id/approve")
  @ApiOperation({ summary: "Approve a seller (activates the shop)" })
  @ApiEnvelopeResponse(AdminSellerDetailDto)
  approve(
    @Param("id") id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.adminSellers.approve(id, actor, getRequestMeta(request));
  }

  @Post(":id/reject")
  @ApiOperation({ summary: "Reject a seller application" })
  @ApiEnvelopeResponse(AdminSellerDetailDto)
  reject(
    @Param("id") id: string,
    @Body() dto: RejectSellerDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.adminSellers.reject(id, dto.reason, actor, getRequestMeta(request));
  }

  @Post(":id/suspend")
  @ApiOperation({ summary: "Suspend a seller and their shop" })
  @ApiEnvelopeResponse(AdminSellerDetailDto)
  suspend(
    @Param("id") id: string,
    @Body() dto: SuspendDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.adminSellers.suspend(id, dto, actor, getRequestMeta(request));
  }

  @Post(":id/bulk-cancel-orders")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Cancel all open shop orders of a seller (restock + refunds + audit)" })
  @ApiEnvelopeResponse(BulkCancelResultDto)
  bulkCancelOrders(
    @Param("id") id: string,
    @Body() dto: BulkCancelOrdersDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.adminSellers.bulkCancelOpenOrders(id, dto, actor, getRequestMeta(request));
  }

  @Post(":id/reactivate")
  @ApiOperation({ summary: "Reactivate a suspended seller" })
  @ApiEnvelopeResponse(AdminSellerDetailDto)
  reactivate(
    @Param("id") id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.adminSellers.reactivate(id, actor, getRequestMeta(request));
  }

  @Get(":id/documents/:docId")
  @ApiOperation({ summary: "Stream a seller document (private)" })
  @ApiOkResponse({
    description:
      "The document file (binary), proxied through the same-origin admin endpoint",
    schema: { type: "string", format: "binary" },
  })
  async getDocument(
    @Param("id") id: string,
    @Param("docId") docId: string,
    @Res() response: Response,
  ) {
    const location = await this.adminSellers.getDocumentPath(id, docId);
    // Local driver returns an absolute path; remote drivers return a short-lived
    // signed URL. Fetch remote objects server-side and proxy the bytes so the
    // browser never follows a cross-origin private-storage redirect.
    if (/^https?:\/\//.test(location)) {
      await this.proxyDocument(location, response);
      return;
    }
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("Content-Disposition", "inline");
    response.sendFile(location, (error: Error | undefined) => {
      if (!error || response.headersSent) {
        return;
      }
      response.status(HttpStatus.NOT_FOUND).json({
        success: false,
        statusCode: HttpStatus.NOT_FOUND,
        error: { code: ErrorCode.NOT_FOUND, message: "Document is unavailable" },
      });
    });
  }

  private async proxyDocument(location: string, response: Response): Promise<void> {
    const upstream = await this.fetchDocumentResponse(location);
    if (!upstream.ok) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Document is unavailable");
    }

    const contentType = (upstream.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (!ALLOWED_DOCUMENT_CONTENT_TYPES.has(contentType)) {
      throw AppException.internal("Unsupported document format");
    }

    const declaredLength = upstream.headers.get("content-length");
    if (declaredLength !== null) {
      const length = Number(declaredLength);
      if (!Number.isFinite(length) || length < 0) {
        throw AppException.internal("Document storage returned an invalid size");
      }
      if (length > MAX_DOCUMENT_BYTES) {
        throw AppException.internal("Document is too large");
      }
    }

    const reader = upstream.body?.getReader();
    if (!reader) {
      throw AppException.internal("Document storage returned no content");
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (!value) {
          continue;
        }
        total += value.byteLength;
        if (total > MAX_DOCUMENT_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw AppException.internal("Document is too large");
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      throw AppException.internal("Could not read the document from storage");
    }
    if (total === 0) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Document is unavailable");
    }

    const buffer = Buffer.concat(
      chunks.map((chunk) => Buffer.from(chunk)),
      total,
    );
    response.status(HttpStatus.OK);
    response.setHeader("Content-Type", contentType === "image/jpg" ? "image/jpeg" : contentType);
    response.setHeader("Content-Length", String(buffer.length));
    response.setHeader("Content-Disposition", "inline");
    response.setHeader("Cache-Control", "private, no-store");
    response.send(buffer);
  }

  private async fetchDocumentResponse(location: string): Promise<globalThis.Response> {
    let current: URL;
    try {
      current = new URL(location);
    } catch {
      throw AppException.internal("Document storage returned an invalid URL");
    }

    for (let redirects = 0; redirects <= MAX_DOCUMENT_REDIRECTS; redirects += 1) {
      if (!this.isTrustedDocumentHost(current)) {
        throw AppException.internal("Document storage host is not trusted");
      }
      let upstream: globalThis.Response;
      try {
        upstream = await fetch(current, {
          cache: "no-store",
          redirect: "manual",
          signal: AbortSignal.timeout(DOCUMENT_FETCH_TIMEOUT_MS),
        });
      } catch {
        throw AppException.internal("Could not load the document from storage");
      }
      if (upstream.status >= 300 && upstream.status < 400) {
        const next = upstream.headers.get("location");
        if (!next) {
          throw AppException.notFound(ErrorCode.NOT_FOUND, "Document is unavailable");
        }
        try {
          current = new URL(next, current);
        } catch {
          throw AppException.internal("Document storage returned an invalid redirect");
        }
        continue;
      }
      return upstream;
    }
    throw AppException.internal("Document storage redirected too many times");
  }

  private isTrustedDocumentHost(url: URL): boolean {
    if (url.protocol !== "https:") {
      return false;
    }
    const host = url.hostname.toLowerCase();
    if (CLOUDINARY_DOCUMENT_HOSTS.has(host)) {
      return true;
    }
    const endpoint = this.config.values.S3_ENDPOINT;
    if (endpoint) {
      try {
        if (new URL(endpoint).hostname.toLowerCase() === host) {
          return true;
        }
      } catch {
        // Ignore an invalid optional endpoint; the provider regex below still applies.
      }
    }
    return /(^|\.)s3([.-][a-z0-9-]+)*\.amazonaws\.com(\.cn)?$/.test(host);
  }
}
