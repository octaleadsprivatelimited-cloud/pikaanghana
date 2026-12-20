ALTER TABLE `Coupon`
    ADD COLUMN `collectionIds` JSON NULL,
    ADD COLUMN `customerIds` JSON NULL,
    ADD COLUMN `customerTags` JSON NULL,
    ADD COLUMN `firstOrderOnly` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `combinesWithOnlineOffer` BOOLEAN NOT NULL DEFAULT true;
