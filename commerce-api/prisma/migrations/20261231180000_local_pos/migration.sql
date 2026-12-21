CREATE TABLE `LocalPosRegister` (
  `id` CHAR(36) NOT NULL, `siteId` CHAR(36) NOT NULL, `code` VARCHAR(24) NOT NULL, `name` VARCHAR(80) NOT NULL,
  `active` BOOLEAN NOT NULL DEFAULT true, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `LocalPosRegister_siteId_code_key`(`siteId`, `code`), PRIMARY KEY (`id`),
  CONSTRAINT `LocalPosRegister_siteId_fkey` FOREIGN KEY (`siteId`) REFERENCES `WarehouseSite`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LocalPosShift` (
  `id` CHAR(36) NOT NULL, `registerId` CHAR(36) NOT NULL, `activeRegisterId` CHAR(36), `openedBy` CHAR(36) NOT NULL,
  `openedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `closedAt` DATETIME(3), `closedBy` CHAR(36),
  `openingMinor` BIGINT NOT NULL, `expectedMinor` BIGINT, `closingMinor` BIGINT,
  UNIQUE INDEX `LocalPosShift_activeRegisterId_key`(`activeRegisterId`), INDEX `LocalPosShift_registerId_openedAt_idx`(`registerId`, `openedAt`), PRIMARY KEY (`id`),
  CONSTRAINT `LocalPosShift_registerId_fkey` FOREIGN KEY (`registerId`) REFERENCES `LocalPosRegister`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LocalPosCashMovement` (
  `id` CHAR(36) NOT NULL, `shiftId` CHAR(36) NOT NULL, `userId` CHAR(36) NOT NULL, `kind` VARCHAR(16) NOT NULL,
  `amountMinor` BIGINT NOT NULL, `note` VARCHAR(200) NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `LocalPosCashMovement_shiftId_createdAt_idx`(`shiftId`, `createdAt`), PRIMARY KEY (`id`),
  CONSTRAINT `LocalPosCashMovement_shiftId_fkey` FOREIGN KEY (`shiftId`) REFERENCES `LocalPosShift`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LocalPosSale` (
  `orderId` CHAR(36) NOT NULL, `shiftId` CHAR(36) NOT NULL, `cashierId` CHAR(36) NOT NULL, `tender` VARCHAR(10) NOT NULL,
  `fulfilment` VARCHAR(16) NOT NULL, `status` VARCHAR(16) NOT NULL, `revision` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `LocalPosSale_shiftId_createdAt_idx`(`shiftId`, `createdAt`), PRIMARY KEY (`orderId`),
  CONSTRAINT `LocalPosSale_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `LocalPosSale_shiftId_fkey` FOREIGN KEY (`shiftId`) REFERENCES `LocalPosShift`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LocalPosReturn` (
  `id` CHAR(36) NOT NULL, `orderId` CHAR(36) NOT NULL, `itemId` CHAR(36) NOT NULL, `openedBy` CHAR(36) NOT NULL,
  `reviewedBy` CHAR(36), `executionShiftId` CHAR(36), `kind` VARCHAR(12) NOT NULL, `status` VARCHAR(16) NOT NULL,
  `quantity` INTEGER NOT NULL, `amountMinor` BIGINT NOT NULL, `replacementId` CHAR(36), `replacementSku` VARCHAR(100),
  `restock` BOOLEAN NOT NULL, `reason` VARCHAR(200) NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `decidedAt` DATETIME(3), INDEX `LocalPosReturn_orderId_itemId_status_idx`(`orderId`, `itemId`, `status`),
  INDEX `LocalPosReturn_executionShiftId_idx`(`executionShiftId`), INDEX `LocalPosReturn_itemId_idx`(`itemId`), PRIMARY KEY (`id`),
  CONSTRAINT `LocalPosReturn_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `LocalPosSale`(`orderId`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `LocalPosReturn_itemId_fkey` FOREIGN KEY (`itemId`) REFERENCES `OrderItem`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `LocalPosReturn_executionShiftId_fkey` FOREIGN KEY (`executionShiftId`) REFERENCES `LocalPosShift`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LocalPosOperation` (
  `key` CHAR(36) NOT NULL, `userId` CHAR(36) NOT NULL, `fingerprint` CHAR(64) NOT NULL, `result` JSON,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
