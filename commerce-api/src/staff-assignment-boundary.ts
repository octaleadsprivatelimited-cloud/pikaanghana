import type { Prisma } from "@prisma/client";
import { AppError } from "./errors.js";

export type AssignedReturnScope = { staffId: string };

export async function assertAssignedReturn(tx: Prisma.TransactionClient, orderId: string, scope?: AssignedReturnScope) {
  if (!scope) return;
  // A current locking read makes a concurrent task removal or staff suspension
  // take effect before the mutation when it commits first.
  const found = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT task.id FROM LocalStaffTask task
    INNER JOIN LocalStaffMember staffMember ON staffMember.id = task.memberId
    INNER JOIN User staff ON staff.id = staffMember.userId
    INNER JOIN UserRoleAssignment assignment ON assignment.userId = staff.id AND assignment.roleId = staffMember.roleId
    INNER JOIN RolePermission grantRow ON grantRow.roleId = staffMember.roleId
    INNER JOIN Permission capability ON capability.id = grantRow.permissionId AND capability.\`key\` = 'returns:assigned'
    WHERE task.orderId = ${orderId} AND staffMember.userId = ${scope.staffId}
    AND staffMember.status = 'ACTIVE' AND (staffMember.expiresAt IS NULL OR staffMember.expiresAt > UTC_TIMESTAMP(3)) AND staff.disabledAt IS NULL AND staff.role = 'STAFF'
    LIMIT 1 FOR UPDATE
  `;
  if (!found.length) throw new AppError(404, "STAFF_RETURN_NOT_FOUND", "This request is unavailable to your staff account.");
}
