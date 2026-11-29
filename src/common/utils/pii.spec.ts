import { describe, expect, it } from "@jest/globals";

import { maskAdminPayload } from "./pii";

describe("maskAdminPayload", () => {
  it("masks sensitive keys and phone/email values recursively", () => {
    const masked = maskAdminPayload({
      recipient_phone: "01712345678",
      recipient_address: "House 1, Mirpur",
      note: "call rider",
      text: "Rider 01712345678 email test@example.com",
      nested: [{ contact: "01712345678" }],
    });
    expect(masked).toEqual({
      recipient_phone: "[hidden]",
      recipient_address: "[hidden]",
      note: "[hidden]",
      text: "Rider [phone hidden] email [email hidden]",
      nested: [{ contact: "[hidden]" }],
    });
  });
});
