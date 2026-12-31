ALTER TABLE `orders` ADD `external_ref` text;
--> statement-breakpoint
ALTER TABLE `orders` ADD `input_json` text;
--> statement-breakpoint
ALTER TABLE `orders` ADD `artifact_json` text;
--> statement-breakpoint
ALTER TABLE `orders` RENAME COLUMN `reset_worktree` TO `reset_workspace`;
