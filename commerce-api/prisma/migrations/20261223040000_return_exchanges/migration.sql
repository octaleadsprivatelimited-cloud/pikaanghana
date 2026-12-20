CREATE TABLE `ReturnExchange` (
  `returnId` CHAR(36) NOT NULL,
  `replacementVariantId` CHAR(36) NOT NULL,
  `replacementName` VARCHAR(191) NOT NULL,
  `replacementSku` VARCHAR(191) NOT NULL,
  `quantity` INTEGER NOT NULL,
  `originalValueMinor` INTEGER NULL,
  `replacementValueMinor` INTEGER NULL,
  `externalReference` VARCHAR(120) NULL,
  `dispatchHash` CHAR(64) NULL,
  `shippingCostMinor` INTEGER NULL,
  `courier` VARCHAR(100) NULL,
  `trackingNumber` VARCHAR(80) NULL,
  `trackingUrl` TEXT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'REQUESTED',
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`returnId`),
  CONSTRAINT `ReturnExchange_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `ReturnRequest` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
