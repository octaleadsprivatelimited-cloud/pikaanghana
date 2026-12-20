ALTER TABLE `CodRemittance`
    ADD COLUMN `bankReference` VARCHAR(100) NULL,
    ADD COLUMN `requiresBankMatch` BOOLEAN NOT NULL DEFAULT true,
    ADD INDEX `CodRemittance_bankReference_remittedDate_idx` (`bankReference`, `remittedDate`),
    ADD INDEX `CodRemittance_reference_idx` (`reference`);

UPDATE `CodRemittance` SET `requiresBankMatch` = false WHERE `reconciledAt` IS NOT NULL;

ALTER TABLE `Shipment` ADD COLUMN `codExpectedMinor` BIGINT NULL;

CREATE INDEX `CodRemittanceEntry_orderId_idx` ON `CodRemittanceEntry`(`orderId`);
DROP INDEX `CodRemittanceEntry_orderId_key` ON `CodRemittanceEntry`;

CREATE UNIQUE INDEX `BankPayoutMatch_settlementId_key` ON `BankPayoutMatch`(`settlementId`);
ALTER TABLE `BankPayoutMatch`
    DROP PRIMARY KEY,
    MODIFY `settlementId` CHAR(36) NULL,
    ADD PRIMARY KEY (`transactionId`),
    ADD COLUMN `codRemittanceId` CHAR(36) NULL;

DROP INDEX `BankPayoutMatch_transactionId_key` ON `BankPayoutMatch`;
CREATE UNIQUE INDEX `BankPayoutMatch_codRemittanceId_key` ON `BankPayoutMatch`(`codRemittanceId`);
ALTER TABLE `BankPayoutMatch` DROP FOREIGN KEY `BankPayoutMatch_settlementId_fkey`;
ALTER TABLE `BankPayoutMatch`
    ADD CONSTRAINT `BankPayoutMatch_settlementId_fkey` FOREIGN KEY (`settlementId`) REFERENCES `PaymentSettlement`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    ADD CONSTRAINT `BankPayoutMatch_codRemittanceId_fkey` FOREIGN KEY (`codRemittanceId`) REFERENCES `CodRemittance`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    ADD CONSTRAINT `BankPayoutMatch_one_target_check` CHECK ((`settlementId` IS NULL) <> (`codRemittanceId` IS NULL));
