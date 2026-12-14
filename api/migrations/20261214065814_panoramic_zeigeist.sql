-- non-additive: rebuilds ten tables to add check constraints, which SQLite cannot add to a table that exists. Every column and row is kept.
--
-- Written by drizzle-kit but for `source`, whose rebuild is reordered by hand. Items point at `source`, and D1 runs a
-- migration in one transaction, where the PRAGMA foreign_keys below does nothing. So dropping `source` leaves every
-- item pointing at nothing, and renaming a new table into its place does not mend that: only a row going into a table
-- named `source` does. The rows therefore wait in `__old_source` while `source` is dropped and made again, and go back
-- in under their own ids, with the foreign key check put off to the end of the transaction.
PRAGMA defer_foreign_keys = on;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_passkey` (
	`credential_id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`public_key` text NOT NULL,
	`counter` integer DEFAULT 0 NOT NULL,
	`transports` text,
	`last_used_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "passkey_credential_id_check" CHECK(credential_id <> ''),
	CONSTRAINT "passkey_public_key_check" CHECK(public_key <> ''),
	CONSTRAINT "passkey_counter_check" CHECK(typeof(counter) = 'integer' AND counter >= 0),
	CONSTRAINT "passkey_transports_check" CHECK(transports IS NULL OR (json_valid(transports) AND json_type(transports) = 'array')),
	CONSTRAINT "passkey_last_used_at_format" CHECK(last_used_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', last_used_at) IS last_used_at),
	CONSTRAINT "passkey_used_after_created" CHECK(last_used_at IS NULL OR last_used_at >= created_at),
	CONSTRAINT "passkey_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "passkey_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "passkey_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_passkey`("credential_id", "username", "public_key", "counter", "transports", "last_used_at", "created_at", "updated_at") SELECT "credential_id", "username", "public_key", "counter", "transports", "last_used_at", "created_at", "updated_at" FROM `passkey`;--> statement-breakpoint
DROP TABLE `passkey`;--> statement-breakpoint
ALTER TABLE `__new_passkey` RENAME TO `passkey`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_example` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`item_id` text,
	`verdict` text NOT NULL,
	`note` text,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "example_title_check" CHECK(trim(title, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "example_verdict_check" CHECK(verdict IN ('liked', 'disliked')),
	CONSTRAINT "example_note_check" CHECK(note IS NULL OR trim(note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "example_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "example_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "example_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "example_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_example`("id", "title", "item_id", "verdict", "note", "position", "created_at", "updated_at") SELECT "id", "title", "item_id", "verdict", "note", "position", "created_at", "updated_at" FROM `example`;--> statement-breakpoint
DROP TABLE `example`;--> statement-breakpoint
ALTER TABLE `__new_example` RENAME TO `example`;--> statement-breakpoint
CREATE TABLE `__new_exclusion` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "exclusion_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "exclusion_description_check" CHECK(trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "exclusion_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "exclusion_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "exclusion_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "exclusion_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_exclusion`("id", "name", "description", "position", "created_at", "updated_at") SELECT "id", "name", "description", "position", "created_at", "updated_at" FROM `exclusion`;--> statement-breakpoint
DROP TABLE `exclusion`;--> statement-breakpoint
ALTER TABLE `__new_exclusion` RENAME TO `exclusion`;--> statement-breakpoint
CREATE UNIQUE INDEX `exclusion_name_unique` ON `exclusion` (`name`);--> statement-breakpoint
CREATE TABLE `__new_interest` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`strength` text NOT NULL,
	`position` integer NOT NULL,
	`ends_on` text,
	`page_cap` integer,
	`fed_by` text DEFAULT 'feeds' NOT NULL,
	`wants` text DEFAULT 'trickle' NOT NULL,
	`note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "interest_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "interest_description_check" CHECK(trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "interest_strength_check" CHECK(strength IN ('priority', 'boost')),
	CONSTRAINT "interest_ends_on_format" CHECK(ends_on IS NULL OR date(ends_on) IS ends_on),
	CONSTRAINT "interest_page_cap_check" CHECK(page_cap IS NULL OR (typeof(page_cap) = 'integer' AND page_cap > 0)),
	CONSTRAINT "interest_fed_by_check" CHECK(fed_by IN ('feeds', 'search', 'both')),
	CONSTRAINT "interest_wants_check" CHECK(wants IN ('trickle', 'briefing')),
	CONSTRAINT "interest_note_check" CHECK(note IS NULL OR trim(note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "interest_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "interest_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "interest_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "interest_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_interest`("id", "name", "description", "strength", "position", "ends_on", "page_cap", "fed_by", "wants", "note", "created_at", "updated_at") SELECT "id", "name", "description", "strength", "position", "ends_on", "page_cap", "fed_by", "wants", "note", "created_at", "updated_at" FROM `interest`;--> statement-breakpoint
DROP TABLE `interest`;--> statement-breakpoint
ALTER TABLE `__new_interest` RENAME TO `interest`;--> statement-breakpoint
CREATE UNIQUE INDEX `interest_name_unique` ON `interest` (`name`);--> statement-breakpoint
CREATE TABLE `__new_invite` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`username`) REFERENCES `user`(`username`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "invite_token_hash_format" CHECK(length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "invite_expires_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', expires_at) IS expires_at),
	CONSTRAINT "invite_used_at_format" CHECK(used_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', used_at) IS used_at),
	CONSTRAINT "invite_used_after_created" CHECK(used_at IS NULL OR used_at >= created_at),
	CONSTRAINT "invite_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "invite_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "invite_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_invite`("token_hash", "username", "expires_at", "used_at", "created_at", "updated_at") SELECT "token_hash", "username", "expires_at", "used_at", "created_at", "updated_at" FROM `invite`;--> statement-breakpoint
DROP TABLE `invite`;--> statement-breakpoint
ALTER TABLE `__new_invite` RENAME TO `invite`;--> statement-breakpoint
CREATE TABLE `__new_run` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`instance_id` text NOT NULL,
	`started_by` text NOT NULL,
	`cron` text,
	`finished_at` text,
	`summary` text,
	`error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "run_instance_id_check" CHECK(trim(instance_id, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "run_started_by_check" CHECK(started_by IN ('schedule', 'reader', 'hand')),
	CONSTRAINT "run_cron_check" CHECK(cron IS NULL OR trim(cron, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "run_cron_is_the_schedules" CHECK((cron IS NOT NULL) = (started_by = 'schedule')),
	CONSTRAINT "run_finished_at_format" CHECK(finished_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', finished_at) IS finished_at),
	CONSTRAINT "run_ending_needs_finished" CHECK(finished_at IS NOT NULL OR (summary IS NULL AND error IS NULL)),
	CONSTRAINT "run_summary_check" CHECK(summary IS NULL OR (json_valid(summary) AND json_type(summary) = 'object')),
	CONSTRAINT "run_error_check" CHECK(error IS NULL OR trim(error, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "run_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "run_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "run_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_run`("id", "instance_id", "started_by", "cron", "finished_at", "summary", "error", "created_at", "updated_at") SELECT "id", "instance_id", "started_by", "cron", "finished_at", "summary", "error", "created_at", "updated_at" FROM `run`;--> statement-breakpoint
DROP TABLE `run`;--> statement-breakpoint
ALTER TABLE `__new_run` RENAME TO `run`;--> statement-breakpoint
CREATE UNIQUE INDEX `run_instance_id_unique` ON `run` (`instance_id`);--> statement-breakpoint
CREATE TABLE `__new_score` (
	`item_id` text PRIMARY KEY NOT NULL,
	`score` integer NOT NULL,
	`category` text NOT NULL,
	`topic` text NOT NULL,
	`reason` text NOT NULL,
	`model` text NOT NULL,
	`preferences_version_id` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`preferences_version_id`) REFERENCES `preferences_version`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "score_score_range" CHECK(typeof(score) = 'integer' AND score BETWEEN 0 AND 100),
	CONSTRAINT "score_category_check" CHECK(trim(category, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "score_topic_check" CHECK(trim(topic, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "score_reason_check" CHECK(trim(reason, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "score_model_check" CHECK(trim(model, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "score_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "score_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "score_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_score`("item_id", "score", "category", "topic", "reason", "model", "preferences_version_id", "created_at", "updated_at") SELECT "item_id", "score", "category", "topic", "reason", "model", "preferences_version_id", "created_at", "updated_at" FROM `score`;--> statement-breakpoint
DROP TABLE `score`;--> statement-breakpoint
ALTER TABLE `__new_score` RENAME TO `score`;--> statement-breakpoint
CREATE TABLE `__old_source` AS SELECT * FROM `source`;--> statement-breakpoint
DROP TABLE `source`;--> statement-breakpoint
CREATE TABLE `source` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`feed_url` text NOT NULL,
	`kind` text NOT NULL,
	`cadence` text DEFAULT 'weekly' NOT NULL,
	`stance` text DEFAULT 'normal' NOT NULL,
	`stance_note` text,
	`active` integer DEFAULT true NOT NULL,
	`feed_etag` text,
	`feed_last_modified` text,
	`feed_parser` integer,
	`feed_collected_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "source_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_url_check" CHECK(feed_url GLOB 'http://?*' OR feed_url GLOB 'https://?*'),
	CONSTRAINT "source_kind_check" CHECK(kind IN ('read', 'watch', 'listen')),
	CONSTRAINT "source_cadence_check" CHECK(cadence IN ('daily', 'weekly', 'monthly')),
	CONSTRAINT "source_stance_check" CHECK(stance IN ('normal', 'favourite', 'exempt')),
	CONSTRAINT "source_stance_note_check" CHECK(stance_note IS NULL OR trim(stance_note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_stance_note_needs_stance" CHECK(stance_note IS NULL OR stance <> 'normal'),
	CONSTRAINT "source_active_check" CHECK(active IN (0, 1)),
	CONSTRAINT "source_feed_etag_check" CHECK(feed_etag IS NULL OR trim(feed_etag, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_last_modified_check" CHECK(feed_last_modified IS NULL OR trim(feed_last_modified, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_parser_check" CHECK(feed_parser IS NULL OR (typeof(feed_parser) = 'integer' AND feed_parser >= 0)),
	CONSTRAINT "source_feed_collected_at_format" CHECK(feed_collected_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', feed_collected_at) IS feed_collected_at),
	CONSTRAINT "source_feed_parser_needs_collected" CHECK(feed_parser IS NULL OR feed_collected_at IS NOT NULL),
	CONSTRAINT "source_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "source_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "source_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `source`("id", "name", "feed_url", "kind", "cadence", "stance", "stance_note", "active", "feed_etag", "feed_last_modified", "feed_parser", "feed_collected_at", "created_at", "updated_at") SELECT "id", "name", "feed_url", "kind", "cadence", "stance", "stance_note", "active", "feed_etag", "feed_last_modified", "feed_parser", "feed_collected_at", "created_at", "updated_at" FROM `__old_source`;--> statement-breakpoint
DROP TABLE `__old_source`;--> statement-breakpoint
CREATE UNIQUE INDEX `source_feed_url_unique` ON `source` (`feed_url`);--> statement-breakpoint
CREATE INDEX `source_name` ON `source` (`name`);--> statement-breakpoint
CREATE TABLE `__new_spent_challenge` (
	`challenge` text PRIMARY KEY NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "spent_challenge_challenge_check" CHECK(trim(challenge, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "spent_challenge_expires_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', expires_at) IS expires_at),
	CONSTRAINT "spent_challenge_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "spent_challenge_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "spent_challenge_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_spent_challenge`("challenge", "expires_at", "created_at", "updated_at") SELECT "challenge", "expires_at", "created_at", "updated_at" FROM `spent_challenge`;--> statement-breakpoint
DROP TABLE `spent_challenge`;--> statement-breakpoint
ALTER TABLE `__new_spent_challenge` RENAME TO `spent_challenge`;--> statement-breakpoint
CREATE INDEX `spent_challenge_expires_at` ON `spent_challenge` (`expires_at`);--> statement-breakpoint
CREATE TABLE `__new_style_rule` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`body` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "style_rule_body_check" CHECK(trim(body, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "style_rule_position_check" CHECK(typeof(position) = 'integer' AND position >= 0),
	CONSTRAINT "style_rule_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "style_rule_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "style_rule_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_style_rule`("id", "body", "position", "created_at", "updated_at") SELECT "id", "body", "position", "created_at", "updated_at" FROM `style_rule`;--> statement-breakpoint
DROP TABLE `style_rule`;--> statement-breakpoint
ALTER TABLE `__new_style_rule` RENAME TO `style_rule`;