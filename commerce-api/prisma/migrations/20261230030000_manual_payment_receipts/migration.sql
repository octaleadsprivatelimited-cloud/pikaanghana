CREATE TABLE `ManualPaymentReceipt` (
  `orderId` CHAR(36) NOT NULL,
  `transactionId` CHAR(36) NOT NULL,
  `recordedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`orderId`),
  UNIQUE INDEX `ManualPaymentReceipt_transactionId_key` (`transactionId`),
  CONSTRAINT `ManualPaymentReceipt_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `ManualPaymentReceipt_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `BankFeedTransaction` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
