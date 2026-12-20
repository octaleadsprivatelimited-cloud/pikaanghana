CREATE TABLE `StoreTrafficEvent` (
  `id` CHAR(36) NOT NULL,
  `day` DATE NOT NULL,
  `sessionKey` CHAR(64) NOT NULL,
  `visitorKey` CHAR(64) NOT NULL,
  `kind` VARCHAR(16) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `StoreTrafficEvent_day_sessionKey_kind_key` (`day`, `sessionKey`, `kind`),
  INDEX `StoreTrafficEvent_day_kind_idx` (`day`, `kind`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
