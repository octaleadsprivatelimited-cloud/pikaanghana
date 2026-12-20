-- CreateTable
CREATE TABLE `WarehouseSite` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(24) NOT NULL,
    `label` VARCHAR(100) NOT NULL,
    `kind` VARCHAR(20) NOT NULL,
    `address` VARCHAR(300) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `WarehouseSite_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WarehouseAssignment` (
    `siteId` CHAR(36) NOT NULL,
    `userId` CHAR(36) NOT NULL,

    INDEX `WarehouseAssignment_userId_idx`(`userId`),
    PRIMARY KEY (`siteId`, `userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WarehouseStock` (
    `siteId` CHAR(36) NOT NULL,
    `variantId` CHAR(36) NOT NULL,
    `onHand` INTEGER NOT NULL DEFAULT 0,

    INDEX `WarehouseStock_variantId_idx`(`variantId`),
    PRIMARY KEY (`siteId`, `variantId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WarehouseSupplier` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(24) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `email` VARCHAR(254) NOT NULL,
    `phone` VARCHAR(25) NOT NULL,
    `address` VARCHAR(300) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `revision` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `WarehouseSupplier_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WarehousePurchase` (
    `id` CHAR(36) NOT NULL,
    `supplierId` CHAR(36) NOT NULL,
    `siteId` CHAR(36) NOT NULL,
    `reference` VARCHAR(40) NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `expectedAt` DATE NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `closedAt` DATETIME(3) NULL,

    UNIQUE INDEX `WarehousePurchase_reference_key`(`reference`),
    INDEX `WarehousePurchase_siteId_status_createdAt_idx`(`siteId`, `status`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WarehousePurchaseLine` (
    `purchaseId` CHAR(36) NOT NULL,
    `variantId` CHAR(36) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `received` INTEGER NOT NULL DEFAULT 0,
    `unitCostMinor` INTEGER NOT NULL,

    INDEX `WarehousePurchaseLine_variantId_idx`(`variantId`),
    PRIMARY KEY (`purchaseId`, `variantId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WarehouseTransfer` (
    `id` CHAR(36) NOT NULL,
    `fromId` CHAR(36) NOT NULL,
    `toId` CHAR(36) NOT NULL,
    `variantId` CHAR(36) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `reason` VARCHAR(250) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `closedAt` DATETIME(3) NULL,

    INDEX `WarehouseTransfer_fromId_status_createdAt_idx`(`fromId`, `status`, `createdAt`),
    INDEX `WarehouseTransfer_toId_status_createdAt_idx`(`toId`, `status`, `createdAt`),
    INDEX `WarehouseTransfer_variantId_idx`(`variantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WarehouseMovement` (
    `id` CHAR(36) NOT NULL,
    `siteId` CHAR(36) NOT NULL,
    `variantId` CHAR(36) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `reason` VARCHAR(30) NOT NULL,
    `note` VARCHAR(250) NOT NULL,
    `referenceId` CHAR(36) NULL,
    `requestKey` CHAR(36) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `WarehouseMovement_siteId_createdAt_idx`(`siteId`, `createdAt`),
    INDEX `WarehouseMovement_variantId_createdAt_idx`(`variantId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WarehouseAction` (
    `requestKey` CHAR(36) NOT NULL,
    `actorId` CHAR(36) NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `result` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`requestKey`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `WarehouseAssignment` ADD CONSTRAINT `WarehouseAssignment_siteId_fkey` FOREIGN KEY (`siteId`) REFERENCES `WarehouseSite`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehouseAssignment` ADD CONSTRAINT `WarehouseAssignment_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehouseStock` ADD CONSTRAINT `WarehouseStock_siteId_fkey` FOREIGN KEY (`siteId`) REFERENCES `WarehouseSite`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehouseStock` ADD CONSTRAINT `WarehouseStock_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `ProductVariant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehousePurchase` ADD CONSTRAINT `WarehousePurchase_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `WarehouseSupplier`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehousePurchase` ADD CONSTRAINT `WarehousePurchase_siteId_fkey` FOREIGN KEY (`siteId`) REFERENCES `WarehouseSite`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehousePurchaseLine` ADD CONSTRAINT `WarehousePurchaseLine_purchaseId_fkey` FOREIGN KEY (`purchaseId`) REFERENCES `WarehousePurchase`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehousePurchaseLine` ADD CONSTRAINT `WarehousePurchaseLine_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `ProductVariant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehouseTransfer` ADD CONSTRAINT `WarehouseTransfer_fromId_fkey` FOREIGN KEY (`fromId`) REFERENCES `WarehouseSite`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehouseTransfer` ADD CONSTRAINT `WarehouseTransfer_toId_fkey` FOREIGN KEY (`toId`) REFERENCES `WarehouseSite`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehouseTransfer` ADD CONSTRAINT `WarehouseTransfer_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `ProductVariant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehouseMovement` ADD CONSTRAINT `WarehouseMovement_siteId_fkey` FOREIGN KEY (`siteId`) REFERENCES `WarehouseSite`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WarehouseMovement` ADD CONSTRAINT `WarehouseMovement_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `ProductVariant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO `WarehouseSite` (`id`, `code`, `label`, `kind`, `address`)
VALUES ('01db42f5-38f7-4d7f-8fa7-c1d680617135', 'STOREFRONT', 'Online fulfilment', 'PRIMARY', '');
