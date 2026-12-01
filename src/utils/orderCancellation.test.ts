import { describe, expect, it } from "vitest";
import { isOrderInTransit } from "./orderCancellation";

describe("isOrderInTransit", () => {
  it("recognizes shipped orders and active transit tracking statuses", () => {
    expect(isOrderInTransit("shipped")).toBe(true);
    expect(isOrderInTransit("processing", "InTransit")).toBe(true);
    expect(isOrderInTransit("processing", "OUT FOR DELIVERY")).toBe(true);
    expect(isOrderInTransit("processing", "AttemptFail")).toBe(true);
  });

  it("does not treat pre-shipment statuses as in transit", () => {
    expect(isOrderInTransit("placed", "InfoReceived")).toBe(false);
    expect(isOrderInTransit("processing", "Exception")).toBe(false);
  });
});
