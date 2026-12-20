CREATE INDEX `Payment_provider_gatewayTransactionId_idx` ON `Payment` (`provider`, `gatewayTransactionId`);

CREATE TABLE `PaymentSettlement` (
    `id` CHAR(36) NOT NULL,
    `provider` VARCHAR(24) NOT NULL,
    `reference` VARCHAR(100) NOT NULL,
    `payoutDate` DATE NOT NULL,
    `bankMinor` BIGINT NOT NULL,
    `feeMinor` BIGINT NOT NULL,
    `requestKey` CHAR(64) NOT NULL,
    `requestHash` CHAR(64) NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 0,
    `reconciledAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `PaymentSettlement_requestKey_key` (`requestKey`),
    UNIQUE INDEX `PaymentSettlement_provider_reference_key` (`provider`, `reference`),
    INDEX `PaymentSettlement_payoutDate_id_idx` (`payoutDate`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `PaymentSettlementEntry` (
    `id` CHAR(36) NOT NULL,
    `settlementId` CHAR(36) NOT NULL,
    `position` INTEGER NOT NULL,
    `kind` VARCHAR(12) NOT NULL,
    `reference` VARCHAR(100) NOT NULL,
    `amountMinor` BIGINT NOT NULL,
    `paymentId` CHAR(36) NULL,
    `refundId` CHAR(36) NULL,
    UNIQUE INDEX `PaymentSettlementEntry_paymentId_key` (`paymentId`),
    UNIQUE INDEX `PaymentSettlementEntry_refundId_key` (`refundId`),
    UNIQUE INDEX `PaymentSettlementEntry_settlementId_position_key` (`settlementId`, `position`),
    UNIQUE INDEX `PaymentSettlementEntry_settlementId_kind_reference_key` (`settlementId`, `kind`, `reference`),
    PRIMARY KEY (`id`),
    CONSTRAINT `PaymentSettlementEntry_settlementId_fkey` FOREIGN KEY (`settlementId`) REFERENCES `PaymentSettlement`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `PaymentSettlementEntry_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `Payment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `PaymentSettlementEntry_refundId_fkey` FOREIGN KEY (`refundId`) REFERENCES `Refund`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
