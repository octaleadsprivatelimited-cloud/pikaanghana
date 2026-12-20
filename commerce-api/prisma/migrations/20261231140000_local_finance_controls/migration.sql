CREATE TABLE `OperatingExpense` (
  `id` CHAR(36) PRIMARY KEY, `incurredDate` DATE NOT NULL, `category` VARCHAR(20) NOT NULL,
  `reference` VARCHAR(100) NOT NULL UNIQUE, `amountMinor` BIGINT NOT NULL, `description` VARCHAR(160) NOT NULL,
  `revision` INTEGER NOT NULL DEFAULT 0, `voidedAt` DATETIME(3) NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `OperatingExpense_incurredDate_idx` (`incurredDate`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `Refund` ADD COLUMN `completedAt` DATETIME(3) NULL,
  ADD INDEX `Refund_status_completedAt_idx` (`status`, `completedAt`);
UPDATE `Refund` AS r
JOIN (SELECT resourceId, MIN(createdAt) AS happenedAt FROM `AuditLog`
      WHERE action = 'payment.refunded' AND resource = 'refund' GROUP BY resourceId) AS event
  ON event.resourceId = r.id SET r.completedAt = event.happenedAt WHERE r.status = 'SUCCEEDED';
