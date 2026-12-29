ALTER TABLE `orders` ADD `target_machine_id` text;
--> statement-breakpoint
ALTER TABLE `jobs` ADD `machine_id` text;
--> statement-breakpoint
ALTER TABLE `jobs` ADD `local_job_id` text;
--> statement-breakpoint
ALTER TABLE `jobs` ADD `tokens_used` integer;
--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_machine_local_unique` ON `jobs` (`machine_id`, `local_job_id`);
