ALTER TABLE `LocalAppDelivery`
  ADD COLUMN `orderHistoryId` CHAR(36) NULL,
  ADD COLUMN `auditLogId` CHAR(36) NULL,
  ADD CONSTRAINT `LocalAppDelivery_orderHistoryId_fkey` FOREIGN KEY (`orderHistoryId`) REFERENCES `OrderHistory` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `LocalAppDelivery_auditLogId_fkey` FOREIGN KEY (`auditLogId`) REFERENCES `AuditLog` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
