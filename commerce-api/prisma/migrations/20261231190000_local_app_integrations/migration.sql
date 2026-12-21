CREATE TABLE `LocalCommerceApp` (
  `id` CHAR(36) PRIMARY KEY, `name` VARCHAR(80) NOT NULL, `status` VARCHAR(12) NOT NULL DEFAULT 'ACTIVE',
  `scopes` JSON NOT NULL, `plan` VARCHAR(12) NOT NULL, `monthlyMinor` INT NOT NULL DEFAULT 0,
  `revision` INTEGER NOT NULL DEFAULT 0, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LocalAppCredential` (
  `id` CHAR(36) PRIMARY KEY, `appId` CHAR(36) NOT NULL, `digest` CHAR(64) NOT NULL UNIQUE, `suffix` CHAR(6) NOT NULL,
  `revokedAt` DATETIME(3) NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `LocalAppCredential_appId_revokedAt_idx` (`appId`,`revokedAt`),
  CONSTRAINT `LocalAppCredential_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `LocalCommerceApp`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LocalAppUsage` (
  `appId` CHAR(36) NOT NULL, `day` DATE NOT NULL, `route` VARCHAR(40) NOT NULL, `total` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`appId`,`day`,`route`),
  CONSTRAINT `LocalAppUsage_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `LocalCommerceApp`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LocalAppWebhook` (
  `id` CHAR(36) PRIMARY KEY, `appId` CHAR(36) NOT NULL, `event` VARCHAR(30) NOT NULL,
  `sink` VARCHAR(20) NOT NULL, `encryptedSecret` TEXT NOT NULL, `active` BOOLEAN NOT NULL DEFAULT TRUE,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX `LocalAppWebhook_active_createdAt_idx` (`active`,`createdAt`),
  CONSTRAINT `LocalAppWebhook_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `LocalCommerceApp`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LocalAppDelivery` (
  `id` CHAR(36) PRIMARY KEY, `webhookId` CHAR(36) NOT NULL, `eventId` CHAR(36) NOT NULL, `payload` JSON NOT NULL,
  `state` VARCHAR(12) NOT NULL DEFAULT 'PENDING', `attempts` INT NOT NULL DEFAULT 0, `nextAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `receivedAt` DATETIME(3) NULL, `signature` CHAR(64) NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `LocalAppDelivery_webhookId_eventId_key` (`webhookId`,`eventId`), INDEX `LocalAppDelivery_state_nextAt_idx` (`state`,`nextAt`),
  CONSTRAINT `LocalAppDelivery_webhookId_fkey` FOREIGN KEY (`webhookId`) REFERENCES `LocalAppWebhook`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LocalAppAttempt` (
  `id` CHAR(36) PRIMARY KEY, `deliveryId` CHAR(36) NOT NULL, `number` INT NOT NULL, `status` SMALLINT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), UNIQUE INDEX `LocalAppAttempt_deliveryId_number_key` (`deliveryId`,`number`),
  CONSTRAINT `LocalAppAttempt_deliveryId_fkey` FOREIGN KEY (`deliveryId`) REFERENCES `LocalAppDelivery`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
