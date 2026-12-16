-- non-additive: rebuilds `settings_change`, which no table points at, to let a restore name the user it was for, since SQLite cannot change a check. Every column and row is kept, under its own id.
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
	CONSTRAINT "settings_change_username_by_via" CHECK(via = 'restore' OR (username IS NOT NULL) = (via IN ('session', 'token'))),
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
PRAGMA foreign_keys=ON;