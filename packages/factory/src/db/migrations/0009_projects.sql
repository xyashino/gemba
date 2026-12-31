CREATE TABLE `projects` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `adapter` text NOT NULL,
  `root_path` text NOT NULL,
  `max_cells` integer DEFAULT 1 NOT NULL,
  `config_json` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_name_unique` ON `projects` (`name`);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_root_path_unique` ON `projects` (`root_path`);
--> statement-breakpoint
INSERT OR IGNORE INTO `projects` (`id`, `name`, `adapter`, `root_path`, `max_cells`, `config_json`, `created_at`, `updated_at`)
VALUES ('default', 'default', 'git-forge', '__default__', 1, NULL, '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:00.000Z');
--> statement-breakpoint
CREATE TABLE `__new_orders` (
  `id` text PRIMARY KEY NOT NULL,
  `project_id` text DEFAULT 'default' NOT NULL REFERENCES `projects`(`id`) ON DELETE cascade,
  `slug` text NOT NULL,
  `title` text NOT NULL,
  `body` text NOT NULL,
  `line` text NOT NULL,
  `type` text,
  `priority` text NOT NULL,
  `status` text NOT NULL,
  `parent_slug` text,
  `plan_id` text,
  `issue_number` integer,
  `issue_url` text,
  `pr_url` text,
  `pr_number` integer,
  `pr_outcome` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  `started_at` text,
  `delivered_at` text,
  `merged_at` text,
  `reset_worktree` integer DEFAULT false NOT NULL,
  `run_options` text
);
--> statement-breakpoint
INSERT INTO `__new_orders` (`id`, `project_id`, `slug`, `title`, `body`, `line`, `type`, `priority`, `status`, `parent_slug`, `plan_id`, `issue_number`, `issue_url`, `pr_url`, `pr_number`, `pr_outcome`, `created_at`, `updated_at`, `started_at`, `delivered_at`, `merged_at`, `reset_worktree`, `run_options`)
SELECT `id`, 'default', `slug`, `title`, `body`, `line`, `type`, `priority`, `status`, `parent_slug`, `plan_id`, `issue_number`, `issue_url`, `pr_url`, `pr_number`, `pr_outcome`, `created_at`, `updated_at`, `started_at`, `delivered_at`, `merged_at`, `reset_worktree`, `run_options` FROM `orders`;
--> statement-breakpoint
CREATE TABLE `__new_order_steps` (
  `id` text PRIMARY KEY NOT NULL,
  `project_id` text DEFAULT 'default' NOT NULL REFERENCES `projects`(`id`) ON DELETE cascade,
  `order_id` text NOT NULL REFERENCES `__new_orders`(`id`) ON DELETE cascade,
  `station_id` text NOT NULL,
  `status` text NOT NULL,
  `attempts_used` integer DEFAULT 0 NOT NULL,
  `max_attempts` integer NOT NULL,
  `feedback` text,
  `evidence` text,
  `started_at` text,
  `finished_at` text
);
--> statement-breakpoint
INSERT INTO `__new_order_steps` (`id`, `project_id`, `order_id`, `station_id`, `status`, `attempts_used`, `max_attempts`, `feedback`, `evidence`, `started_at`, `finished_at`)
SELECT `id`, 'default', `order_id`, `station_id`, `status`, `attempts_used`, `max_attempts`, `feedback`, `evidence`, `started_at`, `finished_at` FROM `order_steps`;
--> statement-breakpoint
CREATE TABLE `__new_jobs` (
  `id` text PRIMARY KEY NOT NULL,
  `project_id` text DEFAULT 'default' NOT NULL REFERENCES `projects`(`id`) ON DELETE cascade,
  `order_id` text NOT NULL REFERENCES `__new_orders`(`id`) ON DELETE cascade,
  `step_id` text NOT NULL REFERENCES `__new_order_steps`(`id`) ON DELETE cascade,
  `cell_id` text NOT NULL,
  `station_id` text NOT NULL,
  `attempt` integer NOT NULL,
  `status` text NOT NULL,
  `runner` text,
  `model` text,
  `tier` text,
  `duration_ms` integer,
  `session` text,
  `cost_usd` real,
  `usage` text,
  `summary` text,
  `started_at` text NOT NULL,
  `finished_at` text
);
--> statement-breakpoint
INSERT INTO `__new_jobs` (`id`, `project_id`, `order_id`, `step_id`, `cell_id`, `station_id`, `attempt`, `status`, `runner`, `model`, `tier`, `duration_ms`, `session`, `cost_usd`, `usage`, `summary`, `started_at`, `finished_at`)
SELECT `id`, 'default', `order_id`, `step_id`, `cell_id`, `station_id`, `attempt`, `status`, `runner`, `model`, `tier`, `duration_ms`, `session`, `cost_usd`, `usage`, `summary`, `started_at`, `finished_at` FROM `jobs`;
--> statement-breakpoint
CREATE TABLE `__new_incidents` (
  `id` text PRIMARY KEY NOT NULL,
  `project_id` text DEFAULT 'default' NOT NULL REFERENCES `projects`(`id`) ON DELETE cascade,
  `order_id` text NOT NULL REFERENCES `__new_orders`(`id`) ON DELETE cascade,
  `step_id` text REFERENCES `__new_order_steps`(`id`) ON DELETE set null,
  `reason` text NOT NULL,
  `triage_owner` text NOT NULL,
  `summary` text NOT NULL,
  `diagnosis` text,
  `issue_url` text,
  `draft_pr_url` text,
  `resolution` text,
  `created_at` text NOT NULL,
  `resolved_at` text
);
--> statement-breakpoint
INSERT INTO `__new_incidents` (`id`, `project_id`, `order_id`, `step_id`, `reason`, `triage_owner`, `summary`, `diagnosis`, `issue_url`, `draft_pr_url`, `resolution`, `created_at`, `resolved_at`)
SELECT `id`, 'default', `order_id`, `step_id`, `reason`, `triage_owner`, `summary`, `diagnosis`, `issue_url`, `draft_pr_url`, `resolution`, `created_at`, `resolved_at` FROM `incidents`;
--> statement-breakpoint
DROP TABLE `incidents`;
--> statement-breakpoint
DROP TABLE `jobs`;
--> statement-breakpoint
DROP TABLE `order_steps`;
--> statement-breakpoint
DROP TABLE `orders`;
--> statement-breakpoint
ALTER TABLE `__new_orders` RENAME TO `orders`;
--> statement-breakpoint
ALTER TABLE `__new_order_steps` RENAME TO `order_steps`;
--> statement-breakpoint
ALTER TABLE `__new_jobs` RENAME TO `jobs`;
--> statement-breakpoint
ALTER TABLE `__new_incidents` RENAME TO `incidents`;
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_project_slug_unique` ON `orders` (`project_id`, `slug`);
--> statement-breakpoint
CREATE INDEX `orders_project_index` ON `orders` (`project_id`);
--> statement-breakpoint
CREATE INDEX `orders_status_index` ON `orders` (`status`);
--> statement-breakpoint
CREATE INDEX `order_steps_order_index` ON `order_steps` (`order_id`);
--> statement-breakpoint
CREATE INDEX `order_steps_project_index` ON `order_steps` (`project_id`);
--> statement-breakpoint
CREATE INDEX `jobs_order_index` ON `jobs` (`order_id`);
--> statement-breakpoint
CREATE INDEX `jobs_project_index` ON `jobs` (`project_id`);
--> statement-breakpoint
CREATE INDEX `jobs_started_index` ON `jobs` (`started_at`);
--> statement-breakpoint
CREATE INDEX `incidents_order_index` ON `incidents` (`order_id`);
--> statement-breakpoint
CREATE INDEX `incidents_project_index` ON `incidents` (`project_id`);
