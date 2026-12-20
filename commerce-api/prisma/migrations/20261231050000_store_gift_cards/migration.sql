CREATE TABLE `StoreGiftCard` (
  `id` CHAR(36) NOT NULL,
  `tokenHash` CHAR(64) NOT NULL,
  `suffix` CHAR(4) NOT NULL,
  `amountMinor` INTEGER NOT NULL,
  `balanceMinor` INTEGER NOT NULL,
  `userId` CHAR(36) NULL,
  `disabledAt` DATETIME(3) NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `StoreGiftCard_tokenHash_key`(`tokenHash`),
  INDEX `StoreGiftCard_userId_expiresAt_idx`(`userId`, `expiresAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `StoreGiftCard_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `GiftRedemption` (
  `orderId` CHAR(36) NOT NULL,
  `giftCardId` CHAR(36) NOT NULL,
  `amountMinor` INTEGER NOT NULL,
  `restoredAt` DATETIME(3) NULL,
  INDEX `GiftRedemption_giftCardId_idx`(`giftCardId`),
  PRIMARY KEY (`orderId`),
  CONSTRAINT `GiftRedemption_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `GiftRedemption_giftCardId_fkey` FOREIGN KEY (`giftCardId`) REFERENCES `StoreGiftCard`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
