CREATE TABLE `CarrierExpense` (
  `shipmentId` CHAR(36) NOT NULL,
  `incurredDate` DATE NOT NULL,
  `amountMinor` BIGINT NOT NULL,
  `evidenceReference` VARCHAR(100) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`shipmentId`),
  INDEX `CarrierExpense_incurredDate_shipmentId_idx` (`incurredDate`, `shipmentId`),
  CONSTRAINT `CarrierExpense_shipmentId_fkey` FOREIGN KEY (`shipmentId`) REFERENCES `Shipment` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
