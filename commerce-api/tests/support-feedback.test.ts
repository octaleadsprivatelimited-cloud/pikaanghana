import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";
import { saveSupportFeedback, supportFeedbackSchema } from "../src/support-feedback.js";

it("accepts only a one-through-five rating", () => {
  expect(supportFeedbackSchema.safeParse({ score: 5 }).success).toBe(true);
  for (const score of [0, 2.5, 6, "5"]) expect(supportFeedbackSchema.safeParse({ score }).success).toBe(false);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("protects feedback ownership and records only one rating after resolution", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const id = randomUUID(), owner = randomUUID();
  try {
    await db.user.create({ data: { id: owner, name: "Synthetic support customer", email: `feedback-${owner}@example.test` } });
    await db.supportTicket.create({ data: { id, number: `TEST-${id}`, userId: owner, subject: "Synthetic support ticket" } });
    await expect(saveSupportFeedback(db, id, owner, 3)).rejects.toMatchObject({ code: "SUPPORT_FEEDBACK_NOT_AVAILABLE" });
    await db.supportTicket.update({ where: { id }, data: { status: "CLOSED" } });
    await expect(saveSupportFeedback(db, id, randomUUID(), 5)).rejects.toMatchObject({ code: "TICKET_NOT_FOUND" });
    const [a, b] = await Promise.all([saveSupportFeedback(db, id, owner, 4), saveSupportFeedback(db, id, owner, 4)]);
    expect(a).toEqual(b);
    expect(await db.auditLog.count({ where: { resourceId: id, action: "support.satisfaction_recorded" } })).toBe(1);
    await expect(saveSupportFeedback(db, id, owner, 5)).rejects.toMatchObject({ code: "SUPPORT_FEEDBACK_RECORDED" });
    expect(await persistence.getAdminSupportDetail(id)).toMatchObject({ satisfaction: 4, status: "CLOSED" });
  } finally {
    await db.auditLog.deleteMany({ where: { resourceId: id } });
    await db.supportTicket.deleteMany({ where: { id } });
    await db.user.deleteMany({ where: { id: owner } });
    await persistence.disconnect();
  }
});
