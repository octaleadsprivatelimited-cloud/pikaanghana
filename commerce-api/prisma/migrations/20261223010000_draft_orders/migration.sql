CREATE TABLE `DraftOrder` (
    `id` CHAR(36) NOT NULL,
    `status` ENUM('OPEN', 'CONVERTED', 'DISCARDED') NOT NULL DEFAULT 'OPEN',
    `revision` INTEGER NOT NULL DEFAULT 1,
    `payload` JSON NULL,
    `placedOrderId` CHAR(36) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `DraftOrder_placedOrderId_key`(`placedOrderId`),
    INDEX `DraftOrder_status_updatedAt_id_idx`(`status`, `updatedAt`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `DraftOrder` ADD CONSTRAINT `DraftOrder_placedOrderId_fkey` FOREIGN KEY (`placedOrderId`) REFERENCES `Order`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
