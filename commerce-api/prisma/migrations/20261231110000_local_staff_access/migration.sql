ALTER TABLE `User` MODIFY `role` ENUM('CUSTOMER', 'ADMIN', 'MANAGER', 'ORDER_MANAGER', 'INVENTORY_MANAGER', 'SUPPORT', 'FINANCE', 'MARKETING', 'STAFF') NOT NULL DEFAULT 'CUSTOMER';

CREATE TABLE `LocalStaffMember` (
  `id` CHAR(36) NOT NULL,
  `userId` CHAR(36) NULL,
  `roleId` CHAR(36) NOT NULL,
  `email` VARCHAR(254) NOT NULL,
  `displayName` VARCHAR(100) NOT NULL,
  `department` VARCHAR(80) NOT NULL,
  `designation` VARCHAR(80) NOT NULL,
  `phone` VARCHAR(24) NULL,
  `photo` MEDIUMTEXT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'INVITED',
  `revision` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `LocalStaffMember_userId_key`(`userId`),
  UNIQUE INDEX `LocalStaffMember_email_key`(`email`),
  INDEX `LocalStaffMember_roleId_idx`(`roleId`),
  INDEX `LocalStaffMember_status_email_idx`(`status`, `email`),
  PRIMARY KEY (`id`),
  CONSTRAINT `LocalStaffMember_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `LocalStaffMember_roleId_fkey` FOREIGN KEY (`roleId`) REFERENCES `Role`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `LocalSigninEvent` (
  `id` CHAR(36) NOT NULL,
  `userId` CHAR(36) NULL,
  `kind` VARCHAR(20) NOT NULL,
  `device` VARCHAR(64) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `LocalSigninEvent_kind_createdAt_idx`(`kind`, `createdAt`),
  INDEX `LocalSigninEvent_userId_createdAt_idx`(`userId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `LocalSigninEvent_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
