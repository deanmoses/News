-- non-additive: drops `example`, `style_rule`, `follow.stance_note`, `interest.strength` and `interest.item_cap`, which the Worker stopped reading in the release before. Rebuilds `follow` and `interest`, which no table points at, since SQLite cannot drop a column a check names. Every other column and every row of the two is kept.
DROP TABLE `example`;--> statement-breakpoint
DROP TABLE `style_rule`;--> statement-breakpoint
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
	CONSTRAINT "follow_stance_check" CHECK(stance IN ('normal', 'favourite', 'exempt')),
	CONSTRAINT "follow_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "follow_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "follow_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_follow`("username", "source_id", "active", "inactive_reason", "stance", "created_at", "updated_at") SELECT "username", "source_id", "active", "inactive_reason", "stance", "created_at", "updated_at" FROM `follow`;--> statement-breakpoint
DROP TABLE `follow`;--> statement-breakpoint
ALTER TABLE `__new_follow` RENAME TO `follow`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `follow_source_id` ON `follow` (`source_id`);--> statement-breakpoint
CREATE TABLE `__new_interest` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`position` integer NOT NULL,
	`ends_on` text,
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
	CONSTRAINT "interest_ends_on_format" CHECK(ends_on IS NULL OR date(ends_on) IS ends_on),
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
INSERT INTO `__new_interest`("id", "username", "name", "description", "position", "ends_on", "fed_by", "wants", "note", "kinds", "created_at", "updated_at") SELECT "id", "username", "name", "description", "position", "ends_on", "fed_by", "wants", "note", "kinds", "created_at", "updated_at" FROM `interest`;--> statement-breakpoint
DROP TABLE `interest`;--> statement-breakpoint
ALTER TABLE `__new_interest` RENAME TO `interest`;--> statement-breakpoint
CREATE UNIQUE INDEX `interest_username_name` ON `interest` (`username`,`name`);