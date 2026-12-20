CREATE TABLE `CampaignPlan` (
  `id` CHAR(36) NOT NULL,
  `state` VARCHAR(16) NOT NULL,
  `revision` INTEGER NOT NULL DEFAULT 0,
  `runAt` DATETIME(3) NULL,
  `spec` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `CampaignPlan_state_runAt_idx` (`state`, `runAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CampaignPreview` (
  `id` CHAR(36) NOT NULL,
  `campaignId` CHAR(36) NOT NULL,
  `userId` CHAR(36) NOT NULL,
  `eventKey` VARCHAR(120) NOT NULL,
  `payload` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `viewedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `CampaignPreview_campaignId_userId_eventKey_key` (`campaignId`, `userId`, `eventKey`),
  INDEX `CampaignPreview_campaignId_createdAt_idx` (`campaignId`, `createdAt`),
  CONSTRAINT `CampaignPreview_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `CampaignPlan` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `CampaignPreview_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CampaignVisit` (
  `id` CHAR(36) NOT NULL,
  `campaignId` CHAR(36) NOT NULL,
  `visitorDayKey` CHAR(64) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `CampaignVisit_campaignId_visitorDayKey_key` (`campaignId`, `visitorDayKey`),
  INDEX `CampaignVisit_campaignId_createdAt_idx` (`campaignId`, `createdAt`),
  CONSTRAINT `CampaignVisit_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `CampaignPlan` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ProductAlert` (
  `id` CHAR(36) NOT NULL,
  `userId` CHAR(36) NOT NULL,
  `variantId` CHAR(36) NOT NULL,
  `kind` VARCHAR(20) NOT NULL,
  `thresholdMinor` INTEGER NULL,
  `triggeredAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ProductAlert_userId_variantId_kind_key` (`userId`, `variantId`, `kind`),
  INDEX `ProductAlert_triggeredAt_createdAt_idx` (`triggeredAt`, `createdAt`),
  CONSTRAINT `ProductAlert_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ProductAlert_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `ProductVariant` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `Cart` ADD COLUMN `checkoutStartedAt` DATETIME(3) NULL;
