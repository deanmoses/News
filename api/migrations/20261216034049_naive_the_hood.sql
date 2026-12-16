-- non-additive: moves the preferences to tables named for the user, beside the old ones that the running Worker reads, and rebuilds `run` to say that a `user` started it. Every row is kept.
CREATE TABLE `about_user` (
	`username` text PRIMARY KEY NOT NULL,
	`body` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "about_user_body_check" CHECK(trim(body, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "about_user_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "about_user_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "about_user_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE TABLE `user_dislike` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`kinds` text,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "user_dislike_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "user_dislike_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "user_dislike_description_check" CHECK(trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "user_dislike_kinds_check" CHECK(kinds IS NULL OR (json_valid(kinds) AND json_type(kinds) = 'array' AND json_array_length(kinds) > 0)),
	CONSTRAINT "user_dislike_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "user_dislike_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "user_dislike_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "user_dislike_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_dislike_username_name` ON `user_dislike` (`username`,`name`);--> statement-breakpoint
CREATE TABLE `user_like` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`position` integer NOT NULL,
	`ends_on` text,
	`note` text,
	`kinds` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "user_like_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "user_like_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "user_like_description_check" CHECK(trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "user_like_ends_on_format" CHECK(ends_on IS NULL OR date(ends_on) IS ends_on),
	CONSTRAINT "user_like_note_check" CHECK(note IS NULL OR trim(note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "user_like_kinds_check" CHECK(kinds IS NULL OR (json_valid(kinds) AND json_type(kinds) = 'array' AND json_array_length(kinds) > 0)),
	CONSTRAINT "user_like_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "user_like_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "user_like_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "user_like_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_like_username_name` ON `user_like` (`username`,`name`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_run` (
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
	CONSTRAINT "run_started_by_check" CHECK(started_by IN ('schedule', 'user', 'hand')),
	CONSTRAINT "run_cron_check" CHECK(cron IS NULL OR trim(cron, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "run_cron_is_the_schedules" CHECK((cron IS NOT NULL) = (started_by = 'schedule')),
	CONSTRAINT "run_finished_at_format" CHECK(finished_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', finished_at) IS finished_at),
	CONSTRAINT "run_ending_needs_finished" CHECK(finished_at IS NOT NULL OR (summary IS NULL AND error IS NULL)),
	CONSTRAINT "run_summary_check" CHECK(summary IS NULL OR (json_valid(summary) AND json_type(summary) = 'object')),
	CONSTRAINT "run_error_check" CHECK(error IS NULL OR trim(error, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "run_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "run_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "run_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_run`("id", "instance_id", "started_by", "cron", "finished_at", "summary", "error", "created_at", "updated_at") SELECT "id", "instance_id", CASE "started_by" WHEN 'reader' THEN 'user' ELSE "started_by" END, "cron", "finished_at", "summary", "error", "created_at", "updated_at" FROM `run`;--> statement-breakpoint
DROP TABLE `run`;--> statement-breakpoint
ALTER TABLE `__new_run` RENAME TO `run`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `run_instance_id_unique` ON `run` (`instance_id`);--> statement-breakpoint
INSERT INTO `about_user`("username", "body", "created_at", "updated_at") SELECT "username", "body", "created_at", "updated_at" FROM `about_reader`;--> statement-breakpoint
INSERT INTO `user_like`("id", "username", "name", "description", "position", "ends_on", "note", "kinds", "created_at", "updated_at") SELECT "id", "username", "name", "description", "position", "ends_on", "note", "kinds", "created_at", "updated_at" FROM `reader_like`;--> statement-breakpoint
INSERT INTO `user_dislike`("id", "username", "name", "description", "kinds", "position", "created_at", "updated_at") SELECT "id", "username", "name", "description", "kinds", "position", "created_at", "updated_at" FROM `reader_dislike`;