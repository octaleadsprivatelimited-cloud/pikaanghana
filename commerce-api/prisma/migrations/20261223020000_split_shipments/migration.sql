CREATE INDEX `Shipment_orderId_createdAt_idx` ON `Shipment`(`orderId`, `createdAt`);

CREATE TABLE `ShipmentItem` (
  `shipmentId` CHAR(36) NOT NULL,
  `orderItemId` CHAR(36) NOT NULL,
  `quantity` INTEGER NOT NULL,
  INDEX `ShipmentItem_orderItemId_idx` (`orderItemId`),
  PRIMARY KEY (`shipmentId`, `orderItemId`),
  CONSTRAINT `ShipmentItem_shipmentId_fkey` FOREIGN KEY (`shipmentId`) REFERENCES `Shipment`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ShipmentItem_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
