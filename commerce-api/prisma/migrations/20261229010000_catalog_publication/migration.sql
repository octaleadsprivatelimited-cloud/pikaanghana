ALTER TABLE `Product`
  ADD COLUMN `publishAt` DATETIME(3) NULL,
  ADD COLUMN `storefrontEnabled` BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX `Product_status_storefrontEnabled_publishAt_idx`
  ON `Product`(`status`, `storefrontEnabled`, `publishAt`);
