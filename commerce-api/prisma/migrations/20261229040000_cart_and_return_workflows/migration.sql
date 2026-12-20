ALTER TABLE `Cart` ADD COLUMN `deliveryNote` VARCHAR(500) NULL;
ALTER TABLE `ReturnRequest` ADD COLUMN `pickup` JSON NULL;

CREATE TABLE `WishlistShare` (
  `userId` CHAR(36) NOT NULL,
  `tokenHash` CHAR(64) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `WishlistShare_tokenHash_key`(`tokenHash`),
  PRIMARY KEY (`userId`),
  CONSTRAINT `WishlistShare_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SavedCartItem` (
  `cartId` CHAR(36) NOT NULL,
  `variantId` CHAR(36) NOT NULL,
  `quantity` INTEGER NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `SavedCartItem_variantId_idx`(`variantId`),
  PRIMARY KEY (`cartId`, `variantId`),
  CONSTRAINT `SavedCartItem_cartId_fkey` FOREIGN KEY (`cartId`) REFERENCES `Cart`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `SavedCartItem_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `ProductVariant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ReturnPhoto` (
  `id` CHAR(36) NOT NULL,
  `returnId` CHAR(36) NOT NULL,
  `mimeType` VARCHAR(32) NOT NULL,
  `content` MEDIUMBLOB NOT NULL,
  `digest` CHAR(64) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `ReturnPhoto_returnId_digest_key`(`returnId`, `digest`),
  PRIMARY KEY (`id`),
  CONSTRAINT `ReturnPhoto_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `ReturnRequest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
