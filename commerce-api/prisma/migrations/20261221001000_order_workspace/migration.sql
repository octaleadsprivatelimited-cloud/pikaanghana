ALTER TABLE `Order`
    ADD COLUMN `workspace` JSON NULL,
    ADD COLUMN `workspaceRevision` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `archivedAt` DATETIME(3) NULL;

CREATE INDEX `Order_archivedAt_createdAt_idx` ON `Order`(`archivedAt`, `createdAt`);
