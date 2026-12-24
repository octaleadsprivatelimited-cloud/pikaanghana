CREATE TABLE `StoreOwnership` (
  `id` INTEGER NOT NULL PRIMARY KEY,
  `email` VARCHAR(254) NULL,
  `ownerId` CHAR(36) NULL,
  `pendingEmail` VARCHAR(254) NULL,
  `invitationId` CHAR(36) NULL,
  `expiresAt` DATETIME(3) NULL
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
INSERT INTO `StoreOwnership` (`id`) VALUES (1);
