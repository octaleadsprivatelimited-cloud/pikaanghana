CREATE TABLE `CodBankAllocation` (
  `transactionId` CHAR(36) NOT NULL,
  `codRemittanceId` CHAR(36) NOT NULL,
  `amountMinor` BIGINT NOT NULL,
  PRIMARY KEY (`transactionId`, `codRemittanceId`),
  UNIQUE INDEX `CodBankAllocation_codRemittanceId_key` (`codRemittanceId`),
  CONSTRAINT `CodBankAllocation_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `BankPayoutMatch` (`transactionId`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `CodBankAllocation_codRemittanceId_fkey` FOREIGN KEY (`codRemittanceId`) REFERENCES `CodRemittance` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
