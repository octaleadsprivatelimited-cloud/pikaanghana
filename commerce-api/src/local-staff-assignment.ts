import { OrderStatus, type Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { calendarDay, findOwnStaffMember } from "./local-staff-tasks.js";
import type { Principal } from "./security.js";
import type { StaffAssignedCustomer, StaffAssignedOrders, StaffAssignmentOverview, StaffPerformance } from "./local-staff-contract.js";

export const staffAssignedOrderQuery = z.object({
  search: z.string().trim().max(100).default(""), status: z.enum(OrderStatus).optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
}).strict();
export const staffOrderStatuses = Object.values(OrderStatus);
export const staffAssignedCustomerQuery = z.object({ customerId: z.string().uuid() }).strict();
export const staffPerformanceQuery = z.object({ from: z.iso.date(), through: z.iso.date() }).strict().refine(query => {
  const days = (Date.parse(query.through) - Date.parse(query.from)) / 86_400_000;
  return days >= 0 && days <= 365 && query.from >= "2000-01-01";
}, "Choose up to 366 days.");

const orderSummary = {
  id: true, number: true, status: true, total: true, currency: true, createdAt: true,
  items: { select: { id: true, sku: true, name: true, quantity: true } },
} satisfies Prisma.OrderSelect;
type Summary = Prisma.OrderGetPayload<{ select: typeof orderSummary }>;
const safeOrder = (order: Summary) => ({ ...order, total: order.total.toFixed(2), createdAt: order.createdAt.toISOString() });
const orderScope = (memberId: string): Prisma.OrderWhereInput => ({ localStaffTasks: { some: { memberId } } });
const canSeeCustomer = (actor: Principal) => actor.permissions.includes("customers:assigned") || actor.permissions.includes("customers:read") || actor.permissions.includes("support:read");
const pageSize = 20;

export async function staffAssignedOrders(db: PrismaClient, actor: Principal, query: z.infer<typeof staffAssignedOrderQuery>): Promise<StaffAssignedOrders> {
  const memberId = await findOwnStaffMember(db, actor.sub);
  const where: Prisma.OrderWhereInput = {
    ...orderScope(memberId), status: query.status,
    ...(query.search && { OR: [{ number: { contains: query.search } }, { items: { some: { OR: [{ sku: { contains: query.search } }, { name: { contains: query.search } }] } } }] }),
  };
  const customerAccess = canSeeCustomer(actor);
  const [orders, count] = await db.$transaction([
    db.order.findMany({ where, select: { ...orderSummary,
      user: customerAccess ? { select: { id: true, name: true, role: true, disabledAt: true } } : false },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (query.page - 1) * pageSize, take: pageSize }),
    db.order.count({ where }),
  ]);
  return {
    statuses: staffOrderStatuses,
    page: query.page, pages: Math.min(200, Math.max(1, Math.ceil(count / pageSize))), count,
    orders: orders.map(({ user, ...order }) => ({
      ...safeOrder(order), customer: user?.role === "CUSTOMER" && !user.disabledAt ? { id: user.id, name: user.name } : null,
    })),
  };
}

export async function staffAssignmentOverview(db: PrismaClient, actor: Principal): Promise<StaffAssignmentOverview> {
  const memberId = await findOwnStaffMember(db, actor.sub);
  const order = orderScope(memberId);
  const where = { orderItems: { some: { order } } } satisfies Prisma.ProductVariantWhereInput;
  const customerWhere = { role: "CUSTOMER", disabledAt: null, orders: { some: order } } satisfies Prisma.UserWhereInput;
  const [variants, productCount, customers, customerCount] = await Promise.all([
    db.productVariant.findMany({ where, select: { id: true, sku: true, title: true, product: { select: { name: true } } },
      orderBy: [{ sku: "asc" }, { id: "asc" }], take: 40 }),
    db.productVariant.count({ where }),
    canSeeCustomer(actor) ? db.user.findMany({ where: customerWhere, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 40 }) : [],
    canSeeCustomer(actor) ? db.user.count({ where: customerWhere }) : null,
  ]);
  return { productCount, customerCount, customers, products: variants.map(({ product, ...variant }) => ({ ...variant, name: product.name })) };
}

export async function staffAssignedCustomer(db: PrismaClient, actor: Principal, customerId: string): Promise<StaffAssignedCustomer> {
  if (!canSeeCustomer(actor)) throw new AppError(403, "STAFF_CUSTOMER_PERMISSION_REQUIRED", "Your role cannot view assigned customer profiles.");
  const memberId = await findOwnStaffMember(db, actor.sub);
  const order = orderScope(memberId);
  const customer = await db.user.findFirst({ where: { id: customerId, role: "CUSTOMER", disabledAt: null, orders: { some: order } },
    select: { id: true, name: true, email: true, contactEmail: true, contactMobile: true, mobile: true,
      orders: { where: order, select: orderSummary, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 30 } },
  });
  if (!customer) throw new AppError(404, "STAFF_CUSTOMER_NOT_FOUND", "This customer is unavailable to your staff account.");
  const { id, name, email, contactEmail, contactMobile, mobile, orders } = customer;
  return { id, name, email: contactEmail ?? email, phone: contactMobile ?? mobile, orders: orders.map(safeOrder) };
}

export async function staffPerformance(db: PrismaClient, actor: Principal, query: z.infer<typeof staffPerformanceQuery>): Promise<StaffPerformance> {
  const memberId = await findOwnStaffMember(db, actor.sub);
  const today = calendarDay();
  const from = new Date(`${query.from}T00:00:00+05:30`);
  const until = new Date(Date.parse(`${query.through}T00:00:00+05:30`) + 86_400_000);
  const dateWhere = { gte: from, lt: until };
  const [assigned, completed, pending, overdue, onTimeResult] = await db.$transaction([
    db.localStaffTask.count({ where: { memberId, createdAt: dateWhere } }),
    db.localStaffTask.count({ where: { memberId, completedAt: dateWhere } }),
    db.localStaffTask.count({ where: { memberId, completedAt: null } }),
    db.localStaffTask.count({ where: { memberId, completedAt: null, dueOn: { lt: new Date(`${today}T00:00:00.000Z`) } } }),
    db.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM LocalStaffTask
      WHERE memberId = ${memberId} AND completedAt >= ${from} AND completedAt < ${until}
      AND DATE(DATE_ADD(completedAt, INTERVAL 330 MINUTE)) <= dueOn
    `,
  ]);
  const onTime = Number(onTimeResult[0]?.count ?? 0n);
  return { ...query, assigned, completed, onTime, late: completed - onTime, pending, overdue };
}
