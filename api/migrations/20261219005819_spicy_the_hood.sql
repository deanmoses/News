-- non-additive: rebuilds `item_state` to add a check constraint to its new column, which SQLite cannot add to a table that exists. Every column and row is kept.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_item_state` (
	`username` text NOT NULL,
	`item_id` text NOT NULL,
	`state` text NOT NULL,
	`place` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`username`, `item_id`),
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "item_state_state_check" CHECK(state IN ('read', 'skipped')),
	CONSTRAINT "item_state_place_check" CHECK(place IS NULL OR place IN ('tab', 'left out', 'closed', 'search', 'what we read')),
	CONSTRAINT "item_state_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "item_state_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "item_state_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_item_state`("username", "item_id", "state", "place", "created_at", "updated_at") SELECT "username", "item_id", "state", "place", "created_at", "updated_at" FROM `item_state`;--> statement-breakpoint
DROP TABLE `item_state`;--> statement-breakpoint
ALTER TABLE `__new_item_state` RENAME TO `item_state`;--> statement-breakpoint
PRAGMA foreign_keys=ON;