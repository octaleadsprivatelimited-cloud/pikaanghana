ALTER TABLE `ReturnItem` ADD COLUMN `restocked` INTEGER NOT NULL DEFAULT 0;

CREATE TABLE `OrderApproval` (
  `id` CHAR(36) NOT NULL,
  `orderId` CHAR(36) NOT NULL,
  `approvalType` VARCHAR(20) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'REQUESTED',
  `revision` INTEGER NOT NULL DEFAULT 0,
  `minimumReviews` INTEGER NOT NULL DEFAULT 1,
  `requesterId` CHAR(36) NOT NULL,
  `payload` JSON NOT NULL,
  `events` JSON NOT NULL,
  `requestKey` CHAR(64) NOT NULL,
  `requestHash` CHAR(64) NOT NULL,
  `openScope` VARCHAR(64) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `OrderApproval_requestKey_key`(`requestKey`),
  UNIQUE INDEX `OrderApproval_openScope_key`(`openScope`),
  INDEX `OrderApproval_orderId_createdAt_idx`(`orderId`, `createdAt`),
  INDEX `OrderApproval_status_updatedAt_idx`(`status`, `updatedAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `OrderApproval_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `OrderPacking` (
  `orderId` CHAR(36) NOT NULL,
  `revision` INTEGER NOT NULL DEFAULT 0,
  `checks` JSON NOT NULL,
  `checkedAt` DATETIME(3) NULL,
  `packedAt` DATETIME(3) NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`orderId`),
  CONSTRAINT `OrderPacking_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
