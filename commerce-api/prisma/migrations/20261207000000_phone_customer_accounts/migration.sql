-- Phone-only customers have no fabricated or unverified email address.
-- Existing addresses and the unique email index are preserved; MySQL permits
-- multiple NULL values under this index.
ALTER TABLE `User` MODIFY `email` VARCHAR(191) NULL;
-- Verified phone identity is independent from an editable customer contact.
ALTER TABLE `AuthIdentity` ADD COLUMN `mobile` VARCHAR(191) NULL;
