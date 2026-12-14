CREATE TABLE `example` (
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
	CONSTRAINT "example_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "example_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "example_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE TABLE `exclusion` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "exclusion_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "exclusion_description_check" CHECK(trim(description, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "exclusion_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "exclusion_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "exclusion_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exclusion_name_unique` ON `exclusion` (`name`);--> statement-breakpoint
CREATE TABLE `interest` (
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
	CONSTRAINT "interest_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "interest_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "interest_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `interest_name_unique` ON `interest` (`name`);--> statement-breakpoint
CREATE TABLE `item` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` integer NOT NULL,
	`title` text NOT NULL,
	`link` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`published_on` text NOT NULL,
	`image_url` text,
	`image_looked_up` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `source`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "item_id_format" CHECK(length(id) = 10 AND id NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "item_title_check" CHECK(trim(title, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "item_link_check" CHECK(link GLOB 'http://?*' OR link GLOB 'https://?*'),
	CONSTRAINT "item_published_on_format" CHECK(date(published_on) IS published_on),
	CONSTRAINT "item_image_url_check" CHECK(image_url IS NULL OR image_url GLOB 'http://?*' OR image_url GLOB 'https://?*'),
	CONSTRAINT "item_image_looked_up_check" CHECK(image_looked_up IN (0, 1)),
	CONSTRAINT "item_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "item_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "item_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `item_link_unique` ON `item` (`link`);--> statement-breakpoint
CREATE INDEX `item_source_id` ON `item` (`source_id`);--> statement-breakpoint
CREATE TABLE `item_state` (
	`item_id` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "item_state_state_check" CHECK(state IN ('read', 'skipped')),
	CONSTRAINT "item_state_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "item_state_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "item_state_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE TABLE `preferences_version` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`note` text NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "preferences_version_note_check" CHECK(trim(note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "preferences_version_snapshot_check" CHECK(json_valid(snapshot) AND json_type(snapshot) = 'object'),
	CONSTRAINT "preferences_version_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "preferences_version_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "preferences_version_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE TABLE `score` (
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
	CONSTRAINT "score_model_check" CHECK(trim(model, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "score_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "score_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "score_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE TABLE `site_icon` (
	`host` text PRIMARY KEY NOT NULL,
	`data_url` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "site_icon_host_check" CHECK(host <> '' AND host NOT GLOB '*[/ ]*'),
	CONSTRAINT "site_icon_data_url_check" CHECK(data_url IS NULL OR data_url GLOB 'data:image/?*'),
	CONSTRAINT "site_icon_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "site_icon_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "site_icon_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE TABLE `source` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`feed_url` text NOT NULL,
	`kind` text NOT NULL,
	`stance` text DEFAULT 'normal' NOT NULL,
	`stance_note` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "source_name_check" CHECK(trim(name, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_feed_url_check" CHECK(feed_url GLOB 'http://?*' OR feed_url GLOB 'https://?*'),
	CONSTRAINT "source_kind_check" CHECK(kind IN ('read', 'watch', 'listen')),
	CONSTRAINT "source_stance_check" CHECK(stance IN ('normal', 'favourite', 'exempt')),
	CONSTRAINT "source_stance_note_check" CHECK(stance_note IS NULL OR trim(stance_note, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "source_active_check" CHECK(active IN (0, 1)),
	CONSTRAINT "source_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "source_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "source_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_feed_url_unique` ON `source` (`feed_url`);--> statement-breakpoint
CREATE INDEX `source_name` ON `source` (`name`);--> statement-breakpoint
CREATE TABLE `story` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`label` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "story_label_check" CHECK(trim(label, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "story_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "story_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "story_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE TABLE `story_item` (
	`item_id` text PRIMARY KEY NOT NULL,
	`story_id` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`story_id`) REFERENCES `story`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "story_item_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "story_item_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "story_item_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE INDEX `story_item_story_id` ON `story_item` (`story_id`);--> statement-breakpoint
CREATE TABLE `style_rule` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`body` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "style_rule_body_check" CHECK(trim(body, char(32, 9, 10, 13)) <> ''),
	CONSTRAINT "style_rule_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "style_rule_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "style_rule_updated_after_created" CHECK(updated_at >= created_at)
);
