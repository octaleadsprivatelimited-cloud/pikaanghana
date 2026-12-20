CREATE TABLE `StoreNotice` (
  `id` CHAR(36) NOT NULL,
  `userId` CHAR(36) NOT NULL,
  `template` VARCHAR(80) NOT NULL,
  `reference` VARCHAR(100) NULL,
  `status` VARCHAR(48) NULL,
  `readAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `StoreNotice_userId_createdAt_id_idx`(`userId`, `createdAt`, `id`),
  PRIMARY KEY (`id`),
  CONSTRAINT `StoreNotice_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
