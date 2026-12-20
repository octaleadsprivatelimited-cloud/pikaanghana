ALTER TABLE `PaymentSettlement`
    ADD COLUMN `importedFromFeed` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `feedBankReference` VARCHAR(100) NULL;

CREATE INDEX `PaymentSettlement_feedBankReference_payoutDate_idx` ON `PaymentSettlement`(`feedBankReference`, `payoutDate`);

CREATE TABLE `BankFeedTransaction` (
    `id` CHAR(36) NOT NULL,
    `reference` VARCHAR(100) NOT NULL,
    `bookedDate` DATE NOT NULL,
    `amountMinor` BIGINT NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `BankFeedTransaction_reference_key`(`reference`),
    INDEX `BankFeedTransaction_bookedDate_id_idx`(`bookedDate`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `BankPayoutMatch` (
    `settlementId` CHAR(36) NOT NULL,
    `transactionId` CHAR(36) NOT NULL,
    `matchedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `BankPayoutMatch_transactionId_key`(`transactionId`),
    PRIMARY KEY (`settlementId`),
    CONSTRAINT `BankPayoutMatch_settlementId_fkey` FOREIGN KEY (`settlementId`) REFERENCES `PaymentSettlement`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `BankPayoutMatch_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `BankFeedTransaction`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
