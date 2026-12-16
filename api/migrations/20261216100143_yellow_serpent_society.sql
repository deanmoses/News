-- non-additive: rebuilds `follow` to drop `stance`, whose values the migration before this one copied to `priority`. The running Worker neither reads nor writes it. Every row is kept.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_follow` (
	`username` text NOT NULL,
	`source_id` integer NOT NULL,
	`active` integer NOT NULL,
	`inactive_reason` text,
	`priority` text DEFAULT 'normal' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`username`, `source_id`),
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `source`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "follow_active_check" CHECK(active IN (0, 1)),
	CONSTRAINT "follow_inactive_reason_check" CHECK(inactive_reason IS NULL OR trim(inactive_reason, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "follow_inactive_reason_needs_inactive" CHECK(inactive_reason IS NULL OR active = 0),
	CONSTRAINT "follow_priority_check" CHECK(priority IN ('normal', 'favorite', 'always shown')),
	CONSTRAINT "follow_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "follow_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "follow_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_follow`("username", "source_id", "active", "inactive_reason", "priority", "created_at", "updated_at") SELECT "username", "source_id", "active", "inactive_reason", "priority", "created_at", "updated_at" FROM `follow`;--> statement-breakpoint
DROP TABLE `follow`;--> statement-breakpoint
ALTER TABLE `__new_follow` RENAME TO `follow`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `follow_source_id` ON `follow` (`source_id`);