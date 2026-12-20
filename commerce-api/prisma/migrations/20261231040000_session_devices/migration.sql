ALTER TABLE `Session`
  ADD COLUMN `familyId` CHAR(36) NULL,
  ADD INDEX `Session_userId_familyId_revokedAt_idx`(`userId`, `familyId`, `revokedAt`);
