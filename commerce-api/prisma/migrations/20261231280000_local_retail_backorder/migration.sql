CREATE TABLE `RetailBackorderPolicy` (
  `variantId` CHAR(36) NOT NULL,
  `enabled` BOOLEAN NOT NULL DEFAULT false,
  `maximum` INTEGER NOT NULL,
  `expectedOn` DATE NOT NULL,
  `revision` INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (`variantId`),
  CONSTRAINT `RetailBackorderPolicy_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `ProductVariant` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `RetailBackorder` (
  `id` CHAR(36) NOT NULL,
  `userId` CHAR(36) NOT NULL,
  `variantId` CHAR(36) NOT NULL,
  `orderId` CHAR(36) NULL,
  `quantity` INTEGER NOT NULL,
  `status` VARCHAR(16) NOT NULL,
  `readyUntil` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `RetailBackorder_orderId_key` (`orderId`),
  INDEX `RetailBackorder_userId_status_idx` (`userId`, `status`),
  INDEX `RetailBackorder_variantId_status_idx` (`variantId`, `status`),
  INDEX `RetailBackorder_status_createdAt_idx` (`status`, `createdAt`),
  CONSTRAINT `RetailBackorder_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `ProductVariant` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `RetailBackorder_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `RetailBackorder_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
