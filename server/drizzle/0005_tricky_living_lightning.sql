CREATE TABLE `devices` (
	`user_id` text NOT NULL,
	`device_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `device_id`)
);
--> statement-breakpoint
CREATE INDEX `devices_user_last_seen_idx` ON `devices` (`user_id`,`last_seen_at`);--> statement-breakpoint
INSERT OR IGNORE INTO `devices` (`user_id`, `device_id`, `created_at`, `last_seen_at`)
SELECT `users`.`id`, `json_each`.`value`, `users`.`registered_at`, `users`.`registered_at`
FROM `users`, `json_each`(`users`.`device_ids`)
WHERE `json_valid`(`users`.`device_ids`) AND `json_type`(`users`.`device_ids`) = 'array';--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `device_ids`;