-- non-additive: rebuilds `user` to add a column with check constraints, which SQLite cannot add to a table that exists. Every column and row is kept.
--
-- Written by drizzle-kit, with the rebuild of `user` reordered by `npm run db:rebuild` as the migration ending
-- `_violet_impossible_man.sql` explains: `access_token` and `invite` and `passkey` and `settings_change` and `trial`
-- point at `user`, so the rows wait in `__old_user` while the table is dropped and made again under its own name, and
-- go back in under their own ids, with the foreign key check put off to the end.
PRAGMA defer_foreign_keys = on;--> statement-breakpoint
CREATE TABLE `__old_user` AS SELECT * FROM `user`;--> statement-breakpoint
DROP TABLE `user`;--> statement-breakpoint
CREATE TABLE `user` (
	`username` text PRIMARY KEY NOT NULL,
	`removed_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "user_username_format" CHECK(username GLOB '[a-z]*' AND username NOT GLOB '*[^a-z0-9_]*'),
	CONSTRAINT "user_removed_at_format" CHECK(removed_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', removed_at) IS removed_at),
	CONSTRAINT "user_removed_after_created" CHECK(removed_at IS NULL OR removed_at >= created_at),
	CONSTRAINT "user_created_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	CONSTRAINT "user_updated_at_format" CHECK(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
	CONSTRAINT "user_updated_after_created" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `user`("username", "created_at", "updated_at") SELECT "username", "created_at", "updated_at" FROM `__old_user`;--> statement-breakpoint
DROP TABLE `__old_user`;