-- non-additive: rebuilds `item_open` to key it on the user and the item, one row for both, dropping its `id`; until the new Worker is out, an open is not recorded
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_item_open` (
	`username` text NOT NULL,
	`item_id` text NOT NULL,
	`place` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`username`, `item_id`),
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "item_open_place_check" CHECK(place IN ('tab', 'left out', 'closed', 'search', 'what we read')),
	CONSTRAINT "item_open_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "item_open_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "item_open_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_item_open`("username", "item_id", "place", "created_at", "updated_at") SELECT "username", "item_id", "place", "created_at", "updated_at" FROM `item_open`;--> statement-breakpoint
DROP TABLE `item_open`;--> statement-breakpoint
ALTER TABLE `__new_item_open` RENAME TO `item_open`;--> statement-breakpoint
PRAGMA foreign_keys=ON;