-- non-additive: rebuilds `exclusion` and `interest`, which no table points at, to add the check on `kinds`, which SQLite cannot add to a table that exists. Every column and row is kept.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_exclusion` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`kinds` text,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "exclusion_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "exclusion_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "exclusion_description_check" CHECK(trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "exclusion_kinds_check" CHECK(kinds IS NULL OR (json_valid(kinds) AND json_type(kinds) = 'array' AND json_array_length(kinds) > 0)),
	CONSTRAINT "exclusion_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "exclusion_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "exclusion_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "exclusion_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_exclusion`("id", "username", "name", "description", "kinds", "position", "created_at", "updated_at") SELECT "id", "username", "name", "description", "kinds", "position", "created_at", "updated_at" FROM `exclusion`;--> statement-breakpoint
DROP TABLE `exclusion`;--> statement-breakpoint
ALTER TABLE `__new_exclusion` RENAME TO `exclusion`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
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
	`kinds` text,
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
	CONSTRAINT "interest_kinds_check" CHECK(kinds IS NULL OR (json_valid(kinds) AND json_type(kinds) = 'array' AND json_array_length(kinds) > 0)),
	CONSTRAINT "interest_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "interest_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "interest_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "interest_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_interest`("id", "username", "name", "description", "strength", "position", "ends_on", "item_cap", "fed_by", "wants", "note", "kinds", "created_at", "updated_at") SELECT "id", "username", "name", "description", "strength", "position", "ends_on", "item_cap", "fed_by", "wants", "note", "kinds", "created_at", "updated_at" FROM `interest`;--> statement-breakpoint
DROP TABLE `interest`;--> statement-breakpoint
ALTER TABLE `__new_interest` RENAME TO `interest`;--> statement-breakpoint
CREATE UNIQUE INDEX `interest_username_name` ON `interest` (`username`,`name`);