ALTER TABLE `SupportTicket`
  ADD COLUMN `guestEmail` VARCHAR(254) NULL,
  ADD COLUMN `guestTokenHash` CHAR(64) NULL,
  ADD COLUMN `guestTokenExpiresAt` DATETIME(3) NULL;
