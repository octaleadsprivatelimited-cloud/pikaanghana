ALTER TABLE `Review` ADD COLUMN `merchantReply` VARCHAR(1500) NULL, ADD COLUMN `helpfulCount` INTEGER NOT NULL DEFAULT 0;
CREATE TABLE `ReviewFeedback` (
  `reviewId` CHAR(36) NOT NULL,
  `userId` CHAR(36) NOT NULL,
  `kind` VARCHAR(12) NOT NULL,
  `reason` VARCHAR(500) NULL,
  PRIMARY KEY (`reviewId`, `userId`, `kind`),
  INDEX `ReviewFeedback_userId_idx` (`userId`),
  CONSTRAINT `ReviewFeedback_reviewId_fkey` FOREIGN KEY (`reviewId`) REFERENCES `Review`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ReviewFeedback_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
