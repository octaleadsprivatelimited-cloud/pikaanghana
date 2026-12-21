CREATE TABLE `StorePageVersion` (
  `pageId` CHAR(36) NOT NULL,
  `revision` INTEGER NOT NULL,
  `action` VARCHAR(40) NOT NULL,
  `draft` JSON NOT NULL,
  `published` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`pageId`, `revision`),
  CONSTRAINT `StorePageVersion_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `StorePage` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `StoreThemeVersion` (
  `themeKey` VARCHAR(191) NOT NULL,
  `revision` INTEGER NOT NULL,
  `action` VARCHAR(40) NOT NULL,
  `draft` JSON NOT NULL,
  `published` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`themeKey`, `revision`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `StoreBlogComment` (
  `id` CHAR(36) NOT NULL,
  `pageId` CHAR(36) NOT NULL,
  `userId` CHAR(36) NOT NULL,
  `body` VARCHAR(1000) NOT NULL,
  `status` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
  `revision` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `StoreBlogComment_pageId_status_createdAt_idx` (`pageId`, `status`, `createdAt`),
  INDEX `StoreBlogComment_userId_status_idx` (`userId`, `status`),
  CONSTRAINT `StoreBlogComment_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `StorePage` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `StoreBlogComment_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ReviewMedia` (
  `id` CHAR(36) NOT NULL,
  `reviewId` CHAR(36) NOT NULL,
  `kind` VARCHAR(12) NOT NULL,
  `mimeType` VARCHAR(50) NOT NULL,
  `content` MEDIUMBLOB NOT NULL,
  `digest` CHAR(64) NOT NULL,
  `caption` VARCHAR(160) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ReviewMedia_reviewId_digest_key` (`reviewId`, `digest`),
  INDEX `ReviewMedia_reviewId_createdAt_idx` (`reviewId`, `createdAt`),
  CONSTRAINT `ReviewMedia_reviewId_fkey` FOREIGN KEY (`reviewId`) REFERENCES `Review` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
