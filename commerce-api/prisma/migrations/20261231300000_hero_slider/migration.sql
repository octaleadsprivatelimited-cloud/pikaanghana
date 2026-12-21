CREATE TABLE `HeroSlide` (
  `id` CHAR(36) NOT NULL,
  `hostname` VARCHAR(253) NOT NULL,
  `position` INTEGER NOT NULL,
  `alt` VARCHAR(150) NOT NULL,
  `image` MEDIUMBLOB NOT NULL,

  UNIQUE INDEX `HeroSlide_hostname_position_key` (`hostname`, `position`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
