-- non-additive: moves the likes and dislikes to tables of their names, beside the old ones that the running Worker reads; rebuilds `follow` to respell its stances and `settings_change` to take the new names; and rebuilds `source` without four columns that moved to `follow` and that nothing reads. Every row is kept.
--
-- Written by drizzle-kit, with the rebuild of `source` reordered by `npm run db:rebuild` as the migration ending
-- `_violet_impossible_man.sql` explains: `follow` and `item` and `item_also_in` point at `source`, so the rows wait in
-- `__old_source` while the table is dropped and made again under its own name, and go back in under their own ids, with
-- the foreign key check put off to the end.
PRAGMA defer_foreign_keys = on;--> statement-breakpoint
CREATE TABLE `reader_dislike` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`kinds` text,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "reader_dislike_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "reader_dislike_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "reader_dislike_description_check" CHECK(trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "reader_dislike_kinds_check" CHECK(kinds IS NULL OR (json_valid(kinds) AND json_type(kinds) = 'array' AND json_array_length(kinds) > 0)),
	CONSTRAINT "reader_dislike_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "reader_dislike_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "reader_dislike_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "reader_dislike_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reader_dislike_username_name` ON `reader_dislike` (`username`,`name`);--> statement-breakpoint
CREATE TABLE `reader_like` (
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
	CONSTRAINT "reader_like_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "reader_like_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "reader_like_description_check" CHECK(trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "reader_like_ends_on_format" CHECK(ends_on IS NULL OR date(ends_on) IS ends_on),
	CONSTRAINT "reader_like_note_check" CHECK(note IS NULL OR trim(note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "reader_like_kinds_check" CHECK(kinds IS NULL OR (json_valid(kinds) AND json_type(kinds) = 'array' AND json_array_length(kinds) > 0)),
	CONSTRAINT "reader_like_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "reader_like_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "reader_like_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "reader_like_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reader_like_username_name` ON `reader_like` (`username`,`name`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_follow` (
	`username` text NOT NULL,
	`source_id` integer NOT NULL,
	`active` integer NOT NULL,
	`inactive_reason` text,
	`stance` text DEFAULT 'normal' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`username`, `source_id`),
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `source`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "follow_active_check" CHECK(active IN (0, 1)),
	CONSTRAINT "follow_inactive_reason_check" CHECK(inactive_reason IS NULL OR trim(inactive_reason, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "follow_inactive_reason_needs_inactive" CHECK(inactive_reason IS NULL OR active = 0),
	CONSTRAINT "follow_stance_check" CHECK(stance IN ('normal', 'favorite', 'always shown')),
	CONSTRAINT "follow_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "follow_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "follow_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_follow`("username", "source_id", "active", "inactive_reason", "stance", "created_at", "updated_at") SELECT "username", "source_id", "active", "inactive_reason", CASE "stance" WHEN 'favourite' THEN 'favorite' WHEN 'exempt' THEN 'always shown' ELSE "stance" END, "created_at", "updated_at" FROM `follow`;--> statement-breakpoint
DROP TABLE `follow`;--> statement-breakpoint
ALTER TABLE `__new_follow` RENAME TO `follow`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `follow_source_id` ON `follow` (`source_id`);--> statement-breakpoint
CREATE TABLE `__new_settings_change` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text,
	`via` text NOT NULL,
	`token_name` text,
	`operation` text NOT NULL,
	`subject` text NOT NULL,
	`subject_id` integer,
	`before` text,
	`after` text,
	`why` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "settings_change_via_check" CHECK(via IN ('session', 'token', 'pipeline', 'restore')),
	CONSTRAINT "settings_change_username_by_via" CHECK((username IS NOT NULL) = (via IN ('session', 'token'))),
	CONSTRAINT "settings_change_token_name_check" CHECK(token_name IS NULL OR trim(token_name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "settings_change_token_name_by_via" CHECK((token_name IS NOT NULL) = (via = 'token')),
	CONSTRAINT "settings_change_operation_check" CHECK(trim(operation, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "settings_change_subject_check" CHECK(subject IN ('source', 'about', 'like', 'dislike', 'interest', 'exclusion', 'style_rule', 'example', 'settings')),
	CONSTRAINT "settings_change_before_check" CHECK(before IS NULL OR json_valid(before)),
	CONSTRAINT "settings_change_after_check" CHECK(after IS NULL OR json_valid(after)),
	CONSTRAINT "settings_change_why_check" CHECK(why IS NULL OR trim(why, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "settings_change_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "settings_change_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "settings_change_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_settings_change`("id", "username", "via", "token_name", "operation", "subject", "subject_id", "before", "after", "why", "created_at", "updated_at") SELECT "id", "username", "via", "token_name", "operation", "subject", "subject_id", "before", "after", "why", "created_at", "updated_at" FROM `settings_change`;--> statement-breakpoint
DROP TABLE `settings_change`;--> statement-breakpoint
ALTER TABLE `__new_settings_change` RENAME TO `settings_change`;--> statement-breakpoint
CREATE TABLE `__old_source` AS SELECT * FROM `source`;--> statement-breakpoint
DROP TABLE `source`;--> statement-breakpoint
CREATE TABLE `source` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`feed_url` text NOT NULL,
	`kind` text NOT NULL,
	`cadence` text DEFAULT 'weekly' NOT NULL,
	`feed_etag` text,
	`feed_last_modified` text,
	`feed_parser` integer,
	`feed_collected_at` text,
	`apple_podcasts_id` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "source_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_url_check" CHECK(feed_url GLOB 'http://?*' OR feed_url GLOB 'https://?*'),
	CONSTRAINT "source_kind_check" CHECK(kind IN ('read', 'watch', 'listen')),
	CONSTRAINT "source_cadence_check" CHECK(cadence IN ('daily', 'weekly', 'monthly')),
	CONSTRAINT "source_feed_etag_check" CHECK(feed_etag IS NULL OR trim(feed_etag, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_last_modified_check" CHECK(feed_last_modified IS NULL OR trim(feed_last_modified, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_parser_check" CHECK(feed_parser IS NULL OR (typeof(feed_parser) = 'integer' AND feed_parser >= 0)),
	CONSTRAINT "source_feed_collected_at_format" CHECK(feed_collected_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', feed_collected_at) IS feed_collected_at),
	CONSTRAINT "source_feed_parser_needs_collected" CHECK(feed_parser IS NULL OR feed_collected_at IS NOT NULL),
	CONSTRAINT "source_apple_podcasts_id_check" CHECK(apple_podcasts_id IS NULL OR (typeof(apple_podcasts_id) = 'integer' AND apple_podcasts_id >= 1 AND kind = 'listen')),
	CONSTRAINT "source_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "source_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "source_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `source`("id", "name", "feed_url", "kind", "cadence", "feed_etag", "feed_last_modified", "feed_parser", "feed_collected_at", "apple_podcasts_id", "created_at", "updated_at") SELECT "id", "name", "feed_url", "kind", "cadence", "feed_etag", "feed_last_modified", "feed_parser", "feed_collected_at", "apple_podcasts_id", "created_at", "updated_at" FROM `__old_source`;--> statement-breakpoint
DROP TABLE `__old_source`;--> statement-breakpoint
CREATE UNIQUE INDEX `source_feed_url_unique` ON `source` (`feed_url`);--> statement-breakpoint
CREATE INDEX `source_name` ON `source` (`name`);--> statement-breakpoint
INSERT INTO `reader_like`("id", "username", "name", "description", "position", "ends_on", "note", "kinds", "created_at", "updated_at") SELECT "id", "username", "name", "description", "position", "ends_on", "note", "kinds", "created_at", "updated_at" FROM `interest`;--> statement-breakpoint
INSERT INTO `reader_dislike`("id", "username", "name", "description", "kinds", "position", "created_at", "updated_at") SELECT "id", "username", "name", "description", "kinds", "position", "created_at", "updated_at" FROM `exclusion`;