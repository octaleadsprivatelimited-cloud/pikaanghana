CREATE TABLE `LocalReturnParcel` (
  `returnId` CHAR(36) NOT NULL,
  `trackingCode` VARCHAR(32) NOT NULL,
  `status` VARCHAR(20) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`returnId`),
  UNIQUE KEY `LocalReturnParcel_trackingCode_key` (`trackingCode`),
  CONSTRAINT `LocalReturnParcel_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `ReturnRequest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `LocalReturnParcelScan` (
  `id` CHAR(36) NOT NULL,
  `returnId` CHAR(36) NOT NULL,
  `status` VARCHAR(20) NOT NULL,
  `occurredAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `note` VARCHAR(200) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `LocalReturnParcelScan_returnId_status_key` (`returnId`, `status`),
  CONSTRAINT `LocalReturnParcelScan_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `LocalReturnParcel`(`returnId`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
