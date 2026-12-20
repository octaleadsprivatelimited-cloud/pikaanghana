ALTER TABLE `User`
  ADD COLUMN `profileImage` MEDIUMTEXT NULL,
  ADD COLUMN `customerMetafields` JSON NOT NULL DEFAULT ('{}'),
  ADD COLUMN `smsMarketingConsent` BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN `smsMarketingConsentUpdatedAt` DATETIME(3) NULL;
ALTER TABLE `Address` ADD COLUMN `isBillingDefault` BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE `CustomerGroup` (
  `id` CHAR(36) NOT NULL,
  `name` VARCHAR(80) NOT NULL,
  `filters` JSON NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `CustomerGroup_name_key`(`name`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
