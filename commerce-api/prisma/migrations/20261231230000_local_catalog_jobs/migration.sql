CREATE TABLE `LocalCatalogJob` (
  `id` CHAR(36) NOT NULL PRIMARY KEY,
  `ownerId` CHAR(36) NOT NULL,
  `kind` VARCHAR(12) NOT NULL,
  `status` VARCHAR(12) NOT NULL DEFAULT 'QUEUED',
  `payload` JSON NOT NULL,
  `result` JSON NULL,
  `output` LONGTEXT NULL,
  `attempts` INTEGER NOT NULL DEFAULT 0,
  `errorCode` VARCHAR(75) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `completedAt` DATETIME(3) NULL,
  INDEX `LocalCatalogJob_status_createdAt_id_idx` (`status`, `createdAt`, `id`),
  INDEX `LocalCatalogJob_ownerId_createdAt_id_idx` (`ownerId`, `createdAt`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
