CREATE TABLE `StorePage` (
  `id` CHAR(36) NOT NULL,
  `slug` VARCHAR(100) NOT NULL,
  `title` VARCHAR(150) NOT NULL,
  `draft` JSON NOT NULL,
  `published` JSON NULL,
  `publishedAt` DATETIME(3) NULL,
  `scheduled` JSON NULL,
  `scheduledAt` DATETIME(3) NULL,
  `deletedAt` DATETIME(3) NULL,
  `revision` INTEGER NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `StorePage_slug_key`(`slug`),
  INDEX `StorePage_deletedAt_updatedAt_id_idx`(`deletedAt`, `updatedAt`, `id`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
