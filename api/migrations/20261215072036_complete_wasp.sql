-- non-additive: rebuilds the preference tables to give each row a reader and `settings_change` to record changes to the text about a reader, which SQLite cannot add to tables that exist. Every column and row is kept, and the rows go to the first user.
--
-- Written by drizzle-kit, with the rebuild of `preferences_version` reordered by `npm run db:rebuild` as the migration
-- ending `_violet_impossible_man.sql` explains: `score` points at `preferences_version`, so the rows wait in
-- `__old_preferences_version` while the table is dropped and made again under its own name, and go back in under their
-- own ids, with the foreign key check put off to the end.
PRAGMA defer_foreign_keys = on;--> statement-breakpoint
CREATE TABLE `about_reader` (
	`username` text PRIMARY KEY NOT NULL,
	`body` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "about_reader_body_check" CHECK(trim(body, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "about_reader_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "about_reader_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "about_reader_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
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
	CONSTRAINT "settings_change_subject_check" CHECK(subject IN ('source', 'about', 'interest', 'exclusion', 'style_rule', 'example', 'settings')),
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
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_exclusion` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "exclusion_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "exclusion_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "exclusion_description_check" CHECK(trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "exclusion_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "exclusion_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "exclusion_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "exclusion_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_exclusion`("id", "username", "name", "description", "position", "created_at", "updated_at") SELECT "id", (SELECT "username" FROM "user" WHERE "removed_at" IS NULL ORDER BY "created_at" LIMIT 1), "name", "description", "position", "created_at", "updated_at" FROM `exclusion`;--> statement-breakpoint
DROP TABLE `exclusion`;--> statement-breakpoint
ALTER TABLE `__new_exclusion` RENAME TO `exclusion`;--> statement-breakpoint
CREATE UNIQUE INDEX `exclusion_username_name` ON `exclusion` (`username`,`name`);--> statement-breakpoint
CREATE TABLE `__new_interest` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`strength` text NOT NULL,
	`position` integer NOT NULL,
	`ends_on` text,
	`item_cap` integer,
	`fed_by` text DEFAULT 'feeds' NOT NULL,
	`wants` text DEFAULT 'trickle' NOT NULL,
	`note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "interest_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "interest_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "interest_description_check" CHECK(trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "interest_strength_check" CHECK(strength IN ('priority', 'boost')),
	CONSTRAINT "interest_ends_on_format" CHECK(ends_on IS NULL OR date(ends_on) IS ends_on),
	CONSTRAINT "interest_item_cap_check" CHECK(item_cap IS NULL OR (typeof(item_cap) = 'integer' AND item_cap > 0)),
	CONSTRAINT "interest_fed_by_check" CHECK(fed_by IN ('feeds', 'search', 'both')),
	CONSTRAINT "interest_wants_check" CHECK(wants IN ('trickle', 'briefing')),
	CONSTRAINT "interest_note_check" CHECK(note IS NULL OR trim(note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "interest_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "interest_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "interest_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "interest_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_interest`("id", "username", "name", "description", "strength", "position", "ends_on", "item_cap", "fed_by", "wants", "note", "created_at", "updated_at") SELECT "id", (SELECT "username" FROM "user" WHERE "removed_at" IS NULL ORDER BY "created_at" LIMIT 1), "name", "description", "strength", "position", "ends_on", "item_cap", "fed_by", "wants", "note", "created_at", "updated_at" FROM `interest`;--> statement-breakpoint
DROP TABLE `interest`;--> statement-breakpoint
ALTER TABLE `__new_interest` RENAME TO `interest`;--> statement-breakpoint
CREATE UNIQUE INDEX `interest_username_name` ON `interest` (`username`,`name`);--> statement-breakpoint
CREATE TABLE `__new_example` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`title` text NOT NULL,
	`item_id` text,
	`verdict` text NOT NULL,
	`note` text,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "example_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "example_title_check" CHECK(trim(title, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "example_verdict_check" CHECK(verdict IN ('liked', 'disliked')),
	CONSTRAINT "example_note_check" CHECK(note IS NULL OR trim(note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "example_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "example_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "example_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "example_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_example`("id", "username", "title", "item_id", "verdict", "note", "position", "created_at", "updated_at") SELECT "id", (SELECT "username" FROM "user" WHERE "removed_at" IS NULL ORDER BY "created_at" LIMIT 1), "title", "item_id", "verdict", "note", "position", "created_at", "updated_at" FROM `example`;--> statement-breakpoint
DROP TABLE `example`;--> statement-breakpoint
ALTER TABLE `__new_example` RENAME TO `example`;--> statement-breakpoint
CREATE TABLE `__old_preferences_version` AS SELECT * FROM `preferences_version`;--> statement-breakpoint
DROP TABLE `preferences_version`;--> statement-breakpoint
CREATE TABLE `preferences_version` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`note` text NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "preferences_version_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "preferences_version_note_check" CHECK(trim(note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "preferences_version_snapshot_check" CHECK(json_valid(snapshot) AND json_type(snapshot) = 'object'),
	CONSTRAINT "preferences_version_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "preferences_version_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "preferences_version_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `preferences_version`("username", "id", "note", "snapshot", "created_at", "updated_at") SELECT (SELECT "username" FROM "user" WHERE "removed_at" IS NULL ORDER BY "created_at" LIMIT 1), "id", "note", "snapshot", "created_at", "updated_at" FROM `__old_preferences_version`;--> statement-breakpoint
DROP TABLE `__old_preferences_version`;--> statement-breakpoint
CREATE TABLE `__new_style_rule` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`body` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "style_rule_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "style_rule_body_check" CHECK(trim(body, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "style_rule_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "style_rule_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "style_rule_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "style_rule_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_style_rule`("id", "username", "body", "position", "created_at", "updated_at") SELECT "id", (SELECT "username" FROM "user" WHERE "removed_at" IS NULL ORDER BY "created_at" LIMIT 1), "body", "position", "created_at", "updated_at" FROM `style_rule`;--> statement-breakpoint
DROP TABLE `style_rule`;--> statement-breakpoint
ALTER TABLE `__new_style_rule` RENAME TO `style_rule`;