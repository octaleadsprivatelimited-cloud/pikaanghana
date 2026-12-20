ALTER TABLE `ProductVariant`
  ADD COLUMN `barcode` VARCHAR(64) NULL,
  ADD COLUMN `packageLengthMm` INTEGER NULL,
  ADD COLUMN `packageWidthMm` INTEGER NULL,
  ADD COLUMN `packageHeightMm` INTEGER NULL,
  ADD COLUMN `unitCost` DECIMAL(12,2) NULL,
  ADD UNIQUE INDEX `ProductVariant_barcode_key` (`barcode`);

CREATE TABLE `InventoryStockCount` (
    `id` CHAR(36) NOT NULL,
    `inventoryId` CHAR(36) NOT NULL,
    `requestKey` CHAR(36) NOT NULL,
    `expectedVersion` INTEGER NOT NULL,
    `previousOnHand` INTEGER NOT NULL,
    `countedOnHand` INTEGER NOT NULL,
    `reserved` INTEGER NOT NULL,
    `note` VARCHAR(500) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    UNIQUE INDEX `InventoryStockCount_requestKey_key` (`requestKey`),
    INDEX `InventoryStockCount_inventoryId_createdAt_idx` (`inventoryId`, `createdAt`),
    CONSTRAINT `InventoryStockCount_inventoryId_fkey` FOREIGN KEY (`inventoryId`) REFERENCES `Inventory`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
