CREATE TABLE `RewardMember` (
  `userId` CHAR(36) PRIMARY KEY, `code` VARCHAR(24) NOT NULL UNIQUE, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT `RewardMember_user_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `ReferralClaim` (
  `userId` CHAR(36) PRIMARY KEY, `referrerId` CHAR(36) NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `ReferralClaim_referrerId_idx` (`referrerId`),
  CONSTRAINT `ReferralClaim_buyer_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ReferralClaim_referrer_fkey` FOREIGN KEY (`referrerId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `RewardCredit` (
  `orderId` CHAR(36) NOT NULL, `kind` VARCHAR(12) NOT NULL, `userId` CHAR(36) NOT NULL,
  `points` INTEGER NOT NULL, `unitMinor` INTEGER NOT NULL, `referralPoints` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`orderId`, `kind`),
  INDEX `RewardCredit_userId_idx` (`userId`),
  CONSTRAINT `RewardCredit_user_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `RewardCredit_order_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `RewardRedemption` (
  `id` CHAR(36) PRIMARY KEY, `userId` CHAR(36) NOT NULL, `giftCardId` CHAR(36) NOT NULL UNIQUE, `requestKey` CHAR(36) NOT NULL,
  `points` INTEGER NOT NULL, `valueMinor` INTEGER NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `RewardRedemption_userId_requestKey_key` (`userId`, `requestKey`),
  CONSTRAINT `RewardRedemption_user_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `RewardRedemption_gift_fkey` FOREIGN KEY (`giftCardId`) REFERENCES `StoreGiftCard`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `CatalogSearchDay` (
  `day` DATE NOT NULL, `term` VARCHAR(80) NOT NULL, `visitorHash` CHAR(32) NOT NULL,
  PRIMARY KEY (`day`, `term`, `visitorHash`), INDEX `CatalogSearchDay_day_idx` (`day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `ProductQuestion` (
  `id` CHAR(36) PRIMARY KEY, `productId` CHAR(36) NOT NULL, `userId` CHAR(36) NOT NULL,
  `question` VARCHAR(500) NOT NULL, `answer` VARCHAR(1500) NULL, `status` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
  `revision` INTEGER NOT NULL DEFAULT 0, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `ProductQuestion_productId_status_createdAt_idx` (`productId`, `status`, `createdAt`), INDEX `ProductQuestion_userId_idx` (`userId`),
  CONSTRAINT `ProductQuestion_product_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ProductQuestion_user_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
