ALTER TABLE `SupportTicket`
  ADD COLUMN `category` VARCHAR(16) NOT NULL DEFAULT 'GENERAL',
  ADD COLUMN `orderId` CHAR(36) NULL,
  ADD COLUMN `escalatedAt` DATETIME(3) NULL,
  ADD INDEX `SupportTicket_orderId_idx`(`orderId`),
  ADD CONSTRAINT `SupportTicket_orderId_fkey`
    FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
