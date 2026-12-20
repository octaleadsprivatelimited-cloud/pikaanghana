import { describe, expect, it } from "vitest";
import { firstDelivery, returnDeadline } from "../src/return-deadline.js";

describe("saved online return windows", () => {
  it("counts whole India calendar days and uses the final delivery transition", () => {
    const deliveredAt = firstDelivery([
      { from: "RETURN_REQUESTED", to: "DELIVERED", at: "2030-01-05T06:00:00Z" },
      { from: "SHIPPED", to: "DELIVERED", at: "2030-01-01T18:30:00Z" },
    ]);
    expect(deliveredAt).toBe("2030-01-01T18:30:00.000Z");
    expect(returnDeadline(2, deliveredAt, Date.parse("2030-01-04T18:29:59Z"))).toMatchObject({ throughDate: "2030-01-04", needsReview: false });
    expect(returnDeadline(2, deliveredAt, Date.parse("2030-01-04T18:30:00Z"))).toMatchObject({ throughDate: "2030-01-04", needsReview: true });
  });

  it("keeps legacy orders open and routes timestamp gaps to staff review", () => {
    expect(returnDeadline(undefined)).toMatchObject({ throughDate: null, needsReview: false });
    expect(returnDeadline(0)).toMatchObject({ throughDate: null, needsReview: false });
    expect(returnDeadline(7)).toMatchObject({ throughDate: null, needsReview: true });
  });
});
