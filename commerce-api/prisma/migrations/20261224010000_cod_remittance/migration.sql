CREATE TABLE `CodRemittance` (
    `id` CHAR(36) NOT NULL,
    `courier` VARCHAR(100) NOT NULL,
    `courierKey` VARCHAR(100) NOT NULL,
    `reference` VARCHAR(100) NOT NULL,
    `remittedDate` DATE NOT NULL,
    `receivedMinor` BIGINT NOT NULL,
    `sourceHash` CHAR(64) NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 0,
    `reconciledAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CodRemittance_courierKey_reference_key`(`courierKey`, `reference`),
    INDEX `CodRemittance_remittedDate_id_idx`(`remittedDate`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CodRemittanceEntry` (
    `id` CHAR(36) NOT NULL,
    `remittanceId` CHAR(36) NOT NULL,
    `position` INTEGER NOT NULL,
    `awb` VARCHAR(80) NOT NULL,
    `collectedMinor` BIGINT NOT NULL,
    `feeMinor` BIGINT NOT NULL,
    `orderId` CHAR(36) NULL,
    `shipmentId` CHAR(36) NULL,

    UNIQUE INDEX `CodRemittanceEntry_orderId_key`(`orderId`),
    UNIQUE INDEX `CodRemittanceEntry_shipmentId_key`(`shipmentId`),
    UNIQUE INDEX `CodRemittanceEntry_remittanceId_position_key`(`remittanceId`, `position`),
    UNIQUE INDEX `CodRemittanceEntry_remittanceId_awb_key`(`remittanceId`, `awb`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `CodRemittanceEntry` ADD CONSTRAINT `CodRemittanceEntry_remittanceId_fkey` FOREIGN KEY (`remittanceId`) REFERENCES `CodRemittance`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `CodRemittanceEntry` ADD CONSTRAINT `CodRemittanceEntry_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `CodRemittanceEntry` ADD CONSTRAINT `CodRemittanceEntry_shipmentId_fkey` FOREIGN KEY (`shipmentId`) REFERENCES `Shipment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
