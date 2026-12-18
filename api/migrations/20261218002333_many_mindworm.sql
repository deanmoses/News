-- non-additive: adds the checks on source.feed_checked_at and source.site
--
-- Written by drizzle-kit, with the rebuild of `source` reordered by `npm run db:rebuild` as the migration ending
-- `_violet_impossible_man.sql` explains: `follow` and `item` and `item_also_in` and `item_guid` and `source_retry`
-- point at `source`, so the rows wait in `__old_source` while the table is dropped and made again under its own name,
-- and go back in under their own ids, with the foreign key check put off to the end.
PRAGMA defer_foreign_keys = on;--> statement-breakpoint
CREATE TABLE `__old_source` AS SELECT * FROM `source`;--> statement-breakpoint
DROP TABLE `source`;--> statement-breakpoint
CREATE TABLE `source` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`section` text,
	`feed_url` text NOT NULL,
	`kind` text NOT NULL,
	`cadence` text DEFAULT 'weekly' NOT NULL,
	`feed_etag` text,
	`feed_last_modified` text,
	`feed_parser` integer,
	`feed_collected_at` text,
	`apple_podcasts_id` integer,
	`description` text,
	`feed_checked_at` text,
	`site` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "source_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_section_check" CHECK(section IS NULL OR trim(section, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_url_check" CHECK(feed_url GLOB 'http://?*' OR feed_url GLOB 'https://?*'),
	CONSTRAINT "source_kind_check" CHECK(kind IN ('read', 'watch', 'listen')),
	CONSTRAINT "source_cadence_check" CHECK(cadence IN ('daily', 'weekly', 'monthly')),
	CONSTRAINT "source_feed_etag_check" CHECK(feed_etag IS NULL OR trim(feed_etag, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_last_modified_check" CHECK(feed_last_modified IS NULL OR trim(feed_last_modified, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_parser_check" CHECK(feed_parser IS NULL OR (typeof(feed_parser) = 'integer' AND feed_parser >= 0)),
	CONSTRAINT "source_feed_collected_at_format" CHECK(feed_collected_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', feed_collected_at) IS feed_collected_at),
	CONSTRAINT "source_feed_parser_needs_collected" CHECK(feed_parser IS NULL OR feed_collected_at IS NOT NULL),
	CONSTRAINT "source_apple_podcasts_id_check" CHECK(apple_podcasts_id IS NULL OR (typeof(apple_podcasts_id) = 'integer' AND apple_podcasts_id >= 1 AND kind = 'listen')),
	CONSTRAINT "source_description_check" CHECK(description IS NULL OR trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_checked_at_format" CHECK(feed_checked_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', feed_checked_at) IS feed_checked_at),
	CONSTRAINT "source_site_check" CHECK(site IS NULL OR site GLOB 'http://?*' OR site GLOB 'https://?*'),
	CONSTRAINT "source_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "source_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "source_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `source`("id", "name", "section", "feed_url", "kind", "cadence", "feed_etag", "feed_last_modified", "feed_parser", "feed_collected_at", "apple_podcasts_id", "description", "feed_checked_at", "site", "created_at", "updated_at") SELECT "id", "name", "section", "feed_url", "kind", "cadence", "feed_etag", "feed_last_modified", "feed_parser", "feed_collected_at", "apple_podcasts_id", "description", "feed_checked_at", "site", "created_at", "updated_at" FROM `__old_source`;--> statement-breakpoint
DROP TABLE `__old_source`;--> statement-breakpoint
CREATE UNIQUE INDEX `source_feed_url_unique` ON `source` (`feed_url`);--> statement-breakpoint
CREATE INDEX `source_name` ON `source` (`name`);