CREATE TABLE `TradeCompany` (
  `id` CHAR(36) NOT NULL, `name` VARCHAR(120) NOT NULL, `customerGroup` VARCHAR(60) NOT NULL, `netDays` INT NOT NULL,
  `active` BOOLEAN NOT NULL DEFAULT true, `representative` VARCHAR(191) NULL, `commissionBps` INT NOT NULL DEFAULT 0,
  `revision` INT NOT NULL DEFAULT 1, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`), INDEX `TradeCompany_active_customerGroup_idx` (`active`, `customerGroup`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TradeMember` (
  `companyId` CHAR(36) NOT NULL, `userId` CHAR(36) NOT NULL, `active` BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (`companyId`, `userId`), INDEX `TradeMember_userId_active_idx` (`userId`, `active`),
  CONSTRAINT `TradeMember_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `TradeCompany` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `TradeMember_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TradeLocation` (
  `id` CHAR(36) NOT NULL, `companyId` CHAR(36) NOT NULL, `label` VARCHAR(100) NOT NULL, `line1` VARCHAR(200) NOT NULL,
  `city` VARCHAR(100) NOT NULL, `state` VARCHAR(100) NOT NULL, `postalCode` CHAR(6) NOT NULL, `gstin` CHAR(15) NULL, `active` BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (`id`), INDEX `TradeLocation_companyId_active_idx` (`companyId`, `active`),
  CONSTRAINT `TradeLocation_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `TradeCompany` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TradePriceRule` (
  `id` CHAR(36) NOT NULL, `variantId` CHAR(36) NOT NULL, `scopeKind` VARCHAR(12) NOT NULL, `scopeValue` VARCHAR(60) NOT NULL,
  `state` VARCHAR(100) NOT NULL, `startAt` DATETIME(3) NOT NULL, `endAt` DATETIME(3) NULL, `minimum` INT NOT NULL,
  `tiers` JSON NOT NULL, `active` BOOLEAN NOT NULL DEFAULT true, `revision` INT NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`), INDEX `TradePriceRule_variantId_active_startAt_idx` (`variantId`, `active`, `startAt`),
  INDEX `TradePriceRule_scopeKind_scopeValue_active_idx` (`scopeKind`, `scopeValue`, `active`),
  CONSTRAINT `TradePriceRule_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `ProductVariant` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TradePurchase` (
  `orderId` CHAR(36) NOT NULL, `companyId` CHAR(36) NOT NULL, `poNumber` VARCHAR(32) NOT NULL, `fingerprint` CHAR(64) NOT NULL,
  `companyName` VARCHAR(120) NOT NULL, `locationLabel` VARCHAR(100) NOT NULL, `netDays` INT NOT NULL, `dueDate` DATE NOT NULL,
  `representative` VARCHAR(191) NULL, `commissionBps` INT NOT NULL DEFAULT 0, `commissionBaseMinor` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`orderId`), UNIQUE INDEX `TradePurchase_companyId_poNumber_key` (`companyId`, `poNumber`), INDEX `TradePurchase_dueDate_idx` (`dueDate`),
  CONSTRAINT `TradePurchase_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `TradeCompany` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `TradePurchase_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
