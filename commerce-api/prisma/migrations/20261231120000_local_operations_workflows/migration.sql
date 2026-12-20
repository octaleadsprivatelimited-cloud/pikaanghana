CREATE TABLE `CommerceWorkflowApproval` (
  `id` CHAR(36) NOT NULL,
  `key` CHAR(64) NOT NULL,
  `slot` CHAR(64) NULL,
  `requesterId` CHAR(36) NOT NULL,
  `reviewerId` CHAR(36) NULL,
  `operation` VARCHAR(36) NOT NULL,
  `target` VARCHAR(100) NOT NULL,
  `revision` VARCHAR(100) NOT NULL,
  `status` VARCHAR(20) NOT NULL,
  `body` JSON NOT NULL,
  `headers` JSON NOT NULL,
  `categories` JSON NOT NULL,
  `note` VARCHAR(500) NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `CommerceWorkflowApproval_slot_key` (`slot`),
  KEY `CommerceWorkflowApproval_requesterId_createdAt_idx` (`requesterId`, `createdAt`),
  KEY `CommerceWorkflowApproval_status_createdAt_idx` (`status`, `createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MerchantWorkflowRule` (
  `id` CHAR(36) NOT NULL,
  `revision` INT NOT NULL DEFAULT 0,
  `trigger` VARCHAR(32) NOT NULL,
  `enabled` BOOLEAN NOT NULL DEFAULT true,
  `spec` JSON NOT NULL,
  `cursorAt` DATETIME(3) NOT NULL,
  `cursorId` VARCHAR(36) NOT NULL DEFAULT '',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `MerchantWorkflowRule_enabled_createdAt_idx` (`enabled`, `createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MerchantWorkflowEvent` (
  `id` CHAR(36) NOT NULL,
  `ruleId` CHAR(36) NOT NULL,
  `sourceKey` VARCHAR(80) NOT NULL,
  `trigger` VARCHAR(32) NOT NULL,
  `subject` VARCHAR(150) NOT NULL,
  `message` TEXT NOT NULL,
  `email` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `MerchantWorkflowEvent_ruleId_sourceKey_key` (`ruleId`, `sourceKey`),
  KEY `MerchantWorkflowEvent_createdAt_idx` (`createdAt`),
  CONSTRAINT `MerchantWorkflowEvent_ruleId_fkey` FOREIGN KEY (`ruleId`) REFERENCES `MerchantWorkflowRule` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
