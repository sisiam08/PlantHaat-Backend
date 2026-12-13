import { jest } from "@jest/globals";
import type { Response as ExpressResponse } from "express";

import { ErrorCode } from "../../common/errors/error-codes";
import type { AppConfigService } from "../../config/app-config.service";
import { MAX_DOCUMENT_BYTES } from "../uploads/document.util";
import { AdminSellersController } from "./admin-sellers.controller";
import type { AdminSellersService } from "./admin-sellers.service";

type MockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockFn = (): MockFn => jest.fn<(...args: unknown[]) => Promise<unknown>>();

function response() {
  const res = {
    status: jest.fn(),
    setHeader: jest.fn(),
    send: jest.fn(),
    sendFile: jest.fn(),
    redirect: jest.fn(),
    json: jest.fn(),
    headersSent: false,
  };
  res.status.mockReturnValue(res);
  return res as unknown as ExpressResponse & {
    json: jest.Mock;
    sendFile: jest.Mock;
    headersSent: boolean;
  };
}

function config(s3Endpoint?: string) {
  return {
    values: { STORAGE_DRIVER: "cloudinary", S3_ENDPOINT: s3Endpoint },
  } as unknown as AppConfigService;
}

function pdfResponse(body = new Uint8Array([37, 80, 68, 70])) {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-length": String(body.byteLength),
    },
  });
}

const originalFetch = globalThis.fetch;

describe("AdminSellersController.getDocument", () => {
  let service: { getDocumentPath: MockFn };
  let controller: AdminSellersController;
  let fetchMock: MockFn;

  beforeEach(() => {
    service = { getDocumentPath: mockFn() };
    controller = new AdminSellersController(
      service as unknown as AdminSellersService,
      config(),
    );
    fetchMock = jest.fn() as unknown as MockFn;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("proxies a remote private document through the admin endpoint", async () => {
    const location = "https://api.cloudinary.com/v1_1/demo/raw/download?signed=1";
    service.getDocumentPath.mockResolvedValue(location);
    fetchMock.mockResolvedValue(pdfResponse());
    const res = response();

    await controller.getDocument("sp1", "doc1", res);

    expect(String(fetchMock.mock.calls[0][0])).toBe(location);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      cache: "no-store",
      redirect: "manual",
    });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "application/pdf");
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    expect(res.send).toHaveBeenCalledWith(Buffer.from([37, 80, 68, 70]));
    expect(res.redirect).not.toHaveBeenCalled();
    expect(res.sendFile).not.toHaveBeenCalled();
  });

  it("accepts a trusted Cloudinary redirect and an AWS S3 host", async () => {
    service.getDocumentPath.mockResolvedValue(
      "https://bucket.s3.us-east-1.amazonaws.com/private/doc.pdf?sig=1",
    );
    fetchMock.mockResolvedValue(pdfResponse());
    const res = response();

    await controller.getDocument("sp1", "doc1", res);

    expect(res.send).toHaveBeenCalled();
  });

  it("follows only allowlisted redirect destinations", async () => {
    service.getDocumentPath.mockResolvedValue("https://api.cloudinary.com/start");
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://res.cloudinary.com/demo/raw/upload/doc.pdf" },
        }),
      )
      .mockResolvedValueOnce(pdfResponse());
    const res = response();

    await controller.getDocument("sp1", "doc1", res);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.send).toHaveBeenCalled();
  });

  it("blocks a redirect to an untrusted host (SSRF)", async () => {
    service.getDocumentPath.mockResolvedValue("https://api.cloudinary.com/start");
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data" },
      }),
    );
    const res = response();

    const error = await controller.getDocument("sp1", "doc1", res).catch((caught) => caught);

    expect(error).toMatchObject({ code: ErrorCode.INTERNAL_ERROR });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.send).not.toHaveBeenCalled();
    expect((error as Error).message).not.toContain("169.254");
  });

  it("blocks an untrusted initial storage URL", async () => {
    service.getDocumentPath.mockResolvedValue("https://evil.example/doc.pdf");
    const res = response();

    await expect(controller.getDocument("sp1", "doc1", res)).rejects.toMatchObject({
      code: ErrorCode.INTERNAL_ERROR,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.send).not.toHaveBeenCalled();
  });

  it("rejects an unexpected MIME type without sending the body", async () => {
    service.getDocumentPath.mockResolvedValue("https://api.cloudinary.com/doc");
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "application/zip" },
      }),
    );
    const res = response();

    await expect(controller.getDocument("sp1", "doc1", res)).rejects.toMatchObject({
      code: ErrorCode.INTERNAL_ERROR,
    });
    expect(res.send).not.toHaveBeenCalled();
  });

  it("rejects an oversized declared Content-Length before reading", async () => {
    service.getDocumentPath.mockResolvedValue("https://api.cloudinary.com/doc");
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array([1]), {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-length": String(MAX_DOCUMENT_BYTES + 1),
        },
      }),
    );
    const res = response();

    await expect(controller.getDocument("sp1", "doc1", res)).rejects.toMatchObject({
      code: ErrorCode.INTERNAL_ERROR,
    });
    expect(res.send).not.toHaveBeenCalled();
  });

  it("stops an oversized stream that lies about Content-Length", async () => {
    service.getDocumentPath.mockResolvedValue("https://api.cloudinary.com/doc");
    const big = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new Uint8Array(MAX_DOCUMENT_BYTES + 1));
        stream.close();
      },
    });
    fetchMock.mockResolvedValue(
      new Response(big, {
        status: 200,
        headers: { "content-type": "application/pdf" },
      }),
    );
    const res = response();

    await expect(controller.getDocument("sp1", "doc1", res)).rejects.toMatchObject({
      code: ErrorCode.INTERNAL_ERROR,
    });
    expect(res.send).not.toHaveBeenCalled();
  });

  it("fails safely on an upstream timeout", async () => {
    service.getDocumentPath.mockResolvedValue("https://api.cloudinary.com/doc");
    fetchMock.mockRejectedValue(
      new DOMException("The operation was aborted due to timeout", "TimeoutError"),
    );
    const res = response();

    await expect(controller.getDocument("sp1", "doc1", res)).rejects.toMatchObject({
      code: ErrorCode.INTERNAL_ERROR,
    });
    expect(res.send).not.toHaveBeenCalled();
  });

  it("fails safely when the stream is interrupted mid-response", async () => {
    service.getDocumentPath.mockResolvedValue("https://api.cloudinary.com/doc");
    const interrupted = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new Uint8Array([1]));
        stream.error(new Error("stream interrupted"));
      },
    });
    fetchMock.mockResolvedValue(
      new Response(interrupted, {
        status: 200,
        headers: { "content-type": "application/pdf" },
      }),
    );
    const res = response();

    await expect(controller.getDocument("sp1", "doc1", res)).rejects.toMatchObject({
      code: ErrorCode.INTERNAL_ERROR,
    });
    expect(res.send).not.toHaveBeenCalled();
  });

  it("streams a local path with private no-store headers", async () => {
    service.getDocumentPath.mockResolvedValue("C:\\uploads\\private\\doc.pdf");
    const res = response();

    await controller.getDocument("sp1", "doc1", res);

    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    expect(res.sendFile).toHaveBeenCalledWith(
      "C:\\uploads\\private\\doc.pdf",
      expect.any(Function),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns a safe 404 when a local document file is missing", async () => {
    service.getDocumentPath.mockResolvedValue("C:\\uploads\\private\\missing.pdf");
    const res = response();
    res.sendFile.mockImplementation((...args: unknown[]) => {
      const callback = args[1] as (error: Error) => void;
      callback(new Error("ENOENT"));
    });

    await controller.getDocument("sp1", "doc1", res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
  });

  it("returns a safe not-found error when the stored object is missing", async () => {
    service.getDocumentPath.mockResolvedValue("https://api.cloudinary.com/missing");
    fetchMock.mockResolvedValue(
      new Response(null, { status: 404, headers: { "content-type": "text/html" } }),
    );
    const res = response();

    await expect(controller.getDocument("sp1", "doc1", res)).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
    expect(res.send).not.toHaveBeenCalled();
  });

  it("fails safely without leaking the signed URL when storage is unreachable", async () => {
    const location = "https://api.cloudinary.com/v1_1/demo/raw/download?signed=secret";
    service.getDocumentPath.mockResolvedValue(location);
    fetchMock.mockRejectedValue(new Error("network down"));
    const res = response();

    const error = await controller.getDocument("sp1", "doc1", res).catch((caught) => caught);

    expect(error).toMatchObject({ code: ErrorCode.INTERNAL_ERROR });
    expect((error as Error).message).not.toContain("cloudinary");
    expect((error as Error).message).not.toContain("signed=secret");
    expect(res.send).not.toHaveBeenCalled();
  });
});

