CREATE TABLE `ManagedCollection` (
  `id` CHAR(36) NOT NULL,
  `title` VARCHAR(120) NOT NULL,
  `slug` VARCHAR(100) NOT NULL,
  `description` TEXT NOT NULL,
  `imageUrl` VARCHAR(2000) NULL,
  `imageAlt` VARCHAR(200) NULL,
  `seoTitle` VARCHAR(70) NULL,
  `seoDescription` VARCHAR(170) NULL,
  `status` VARCHAR(12) NOT NULL DEFAULT 'DRAFT',
  `mode` VARCHAR(12) NOT NULL,
  `rules` JSON NOT NULL,
  `featured` BOOLEAN NOT NULL DEFAULT false,
  `position` INTEGER NOT NULL DEFAULT 0,
  `publishAt` DATETIME(3) NULL,
  `revision` INTEGER NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ManagedCollection_slug_key` (`slug`),
  INDEX `ManagedCollection_status_publishAt_idx` (`status`, `publishAt`),
  INDEX `ManagedCollection_position_id_idx` (`position`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ManagedCollectionItem` (
  `collectionId` CHAR(36) NOT NULL,
  `productId` CHAR(36) NOT NULL,
  `position` INTEGER NOT NULL,
  PRIMARY KEY (`collectionId`, `productId`),
  UNIQUE INDEX `ManagedCollectionItem_collectionId_position_key` (`collectionId`, `position`),
  INDEX `ManagedCollectionItem_productId_idx` (`productId`),
  CONSTRAINT `ManagedCollectionItem_collectionId_fkey` FOREIGN KEY (`collectionId`) REFERENCES `ManagedCollection` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ManagedCollectionItem_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
