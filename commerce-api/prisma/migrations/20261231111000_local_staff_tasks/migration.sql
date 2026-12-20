CREATE TABLE `LocalStaffTask` (
  `id` CHAR(36) NOT NULL,
  `memberId` CHAR(36) NOT NULL,
  `orderId` CHAR(36) NULL,
  `title` VARCHAR(120) NOT NULL,
  `dueOn` DATE NOT NULL,
  `completedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `LocalStaffTask_memberId_completedAt_dueOn_idx`(`memberId`, `completedAt`, `dueOn`),
  INDEX `LocalStaffTask_orderId_idx`(`orderId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `LocalStaffTask_memberId_fkey` FOREIGN KEY (`memberId`) REFERENCES `LocalStaffMember`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `LocalStaffTask_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
