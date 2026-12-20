INSERT IGNORE INTO `Permission` (`id`, `key`)
SELECT UUID(), 'returns:read' WHERE EXISTS (SELECT 1 FROM `Role` WHERE `name` = 'FINANCE');

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionId`)
SELECT `Role`.`id`, `Permission`.`id`
FROM `Role` JOIN `Permission` ON `Permission`.`key` = 'returns:read'
WHERE `Role`.`name` = 'FINANCE';
