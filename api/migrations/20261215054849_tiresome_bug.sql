CREATE TABLE `follow` (
	`username` text NOT NULL,
	`source_id` integer NOT NULL,
	`active` integer NOT NULL,
	`inactive_reason` text,
	`stance` text DEFAULT 'normal' NOT NULL,
	`stance_note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`username`, `source_id`),
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `source`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "follow_active_check" CHECK(active IN (0, 1)),
	CONSTRAINT "follow_inactive_reason_check" CHECK(inactive_reason IS NULL OR trim(inactive_reason, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "follow_inactive_reason_needs_inactive" CHECK(inactive_reason IS NULL OR active = 0),
	CONSTRAINT "follow_stance_check" CHECK(stance IN ('normal', 'favourite', 'exempt')),
	CONSTRAINT "follow_stance_note_check" CHECK(stance_note IS NULL OR trim(stance_note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "follow_stance_note_needs_stance" CHECK(stance_note IS NULL OR stance <> 'normal'),
	CONSTRAINT "follow_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "follow_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "follow_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE INDEX `follow_source_id` ON `follow` (`source_id`);--> statement-breakpoint
INSERT INTO `follow`("username", "source_id", "active", "inactive_reason", "stance", "stance_note") SELECT (SELECT "username" FROM "user" WHERE "removed_at" IS NULL ORDER BY "created_at" LIMIT 1), "id", "active", "inactive_reason", "stance", "stance_note" FROM `source` WHERE (SELECT "username" FROM "user" WHERE "removed_at" IS NULL ORDER BY "created_at" LIMIT 1) IS NOT NULL;