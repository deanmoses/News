-- non-additive: rebuilds `score`, which no table points at, to add the check on `through_people`, which SQLite cannot add to a table that exists. Every column and row is kept.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_score` (
	`username` text NOT NULL,
	`item_id` text NOT NULL,
	`score` integer NOT NULL,
	`category` text NOT NULL,
	`topic` text NOT NULL,
	`reason` text NOT NULL,
	`duplicate_of` text,
	`form` text,
	`likes` text,
	`dislikes` text,
	`model` text NOT NULL,
	`preferences_version_id` integer NOT NULL,
	`through_people` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`username`, `item_id`),
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`preferences_version_id`) REFERENCES `preferences_version`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "score_username_check" CHECK(trim(username, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "score_score_range" CHECK(typeof(score) = 'integer' AND score BETWEEN 0 AND 100),
	CONSTRAINT "score_category_check" CHECK(trim(category, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "score_topic_check" CHECK(trim(topic, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "score_model_check" CHECK(trim(model, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "score_through_people_check" CHECK(through_people IN (0, 1)),
	CONSTRAINT "score_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "score_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "score_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_score`("username", "item_id", "score", "category", "topic", "reason", "duplicate_of", "form", "likes", "dislikes", "model", "preferences_version_id", "through_people", "created_at", "updated_at") SELECT "username", "item_id", "score", "category", "topic", "reason", "duplicate_of", "form", "likes", "dislikes", "model", "preferences_version_id", "through_people", "created_at", "updated_at" FROM `score`;--> statement-breakpoint
DROP TABLE `score`;--> statement-breakpoint
ALTER TABLE `__new_score` RENAME TO `score`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `score_item_id` ON `score` (`item_id`);