ALTER TABLE `LocalStaffMember`
    ADD COLUMN `expiresAt` DATETIME(3) NULL,
    ADD COLUMN `allowedCidrs` JSON NULL;
