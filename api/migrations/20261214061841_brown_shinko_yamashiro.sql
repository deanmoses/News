CREATE TABLE `run` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`instance_id` text NOT NULL,
	`started_by` text NOT NULL,
	`cron` text,
	`finished_at` text,
	`summary` text,
	`error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "run_instance_id_check" CHECK(trim(instance_id, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "run_started_by_check" CHECK(started_by IN ('schedule', 'reader', 'hand')),
	CONSTRAINT "run_cron_check" CHECK(cron IS NULL OR trim(cron, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "run_finished_at_format" CHECK(finished_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', finished_at) IS finished_at),
	CONSTRAINT "run_summary_check" CHECK(summary IS NULL OR (json_valid(summary) AND json_type(summary) = 'object')),
	CONSTRAINT "run_error_check" CHECK(error IS NULL OR trim(error, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "run_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "run_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "run_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `run_instance_id_unique` ON `run` (`instance_id`);