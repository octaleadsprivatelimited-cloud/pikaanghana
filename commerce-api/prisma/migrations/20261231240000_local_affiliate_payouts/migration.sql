CREATE TABLE `AffiliatePolicy` (
  `campaignId` CHAR(36) NOT NULL,
  `enabled` BOOLEAN NOT NULL,
  `rateBps` INT NOT NULL,
  `earnedFrom` DATE NOT NULL,
  `revision` INT NOT NULL,
  PRIMARY KEY (`campaignId`),
  CONSTRAINT `AffiliatePolicy_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `CampaignPlan` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `AffiliatePayout` (
  `id` CHAR(36) NOT NULL,
  `campaignId` CHAR(36) NOT NULL,
  `transactionId` CHAR(36) NOT NULL,
  `amountMinor` BIGINT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`), UNIQUE INDEX `AffiliatePayout_transactionId_key` (`transactionId`), INDEX `AffiliatePayout_campaignId_createdAt_idx` (`campaignId`, `createdAt`),
  CONSTRAINT `AffiliatePayout_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `CampaignPlan` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `AffiliatePayout_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `BankFeedTransaction` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `AffiliateCommission` (
  `orderId` CHAR(36) NOT NULL,
  `campaignId` CHAR(36) NOT NULL,
  `payoutId` CHAR(36) NULL,
  `partner` VARCHAR(80) NOT NULL,
  `rateBps` INT NOT NULL,
  `basisMinor` BIGINT NOT NULL,
  `amountMinor` BIGINT NOT NULL,
  `earnedAt` DATETIME(3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`orderId`), INDEX `AffiliateCommission_campaignId_payoutId_earnedAt_idx` (`campaignId`, `payoutId`, `earnedAt`), INDEX `AffiliateCommission_payoutId_idx` (`payoutId`),
  CONSTRAINT `AffiliateCommission_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `AffiliateCommission_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `CampaignPlan` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `AffiliateCommission_payoutId_fkey` FOREIGN KEY (`payoutId`) REFERENCES `AffiliatePayout` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
