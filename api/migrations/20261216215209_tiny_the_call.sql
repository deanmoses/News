CREATE TABLE `source_retry` (
	`source_id` integer NOT NULL,
	`subject` text NOT NULL,
	`asked_at` text NOT NULL,
	`next_at` text NOT NULL,
	`error` text,
	`failing_since` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`source_id`, `subject`),
	FOREIGN KEY (`source_id`) REFERENCES `source`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "source_retry_subject_check" CHECK(subject IN ('feed', 'apple')),
	CONSTRAINT "source_retry_asked_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', asked_at) IS asked_at),
	CONSTRAINT "source_retry_next_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', next_at) IS next_at),
	CONSTRAINT "source_retry_error_check" CHECK(error IS NULL OR trim(error, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_retry_failing_since_format" CHECK(failing_since IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', failing_since) IS failing_since),
	CONSTRAINT "source_retry_failing_has_error" CHECK((error IS NULL) = (failing_since IS NULL)),
	CONSTRAINT "source_retry_feed_has_error" CHECK(subject <> 'feed' OR error IS NOT NULL),
	CONSTRAINT "source_retry_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "source_retry_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "source_retry_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
ALTER TABLE `item` ADD `image_error` text;--> statement-breakpoint
ALTER TABLE `item` ADD `image_failures` integer DEFAULT 0 NOT NULL;