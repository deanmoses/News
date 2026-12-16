ALTER TABLE `item` ADD `grouping_asked` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `run` ADD `username` text REFERENCES user(username);--> statement-breakpoint
ALTER TABLE `run` ADD `is_grouping` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `run_one_going` ON `run` (`username`) WHERE finished_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `run_one_grouping` ON `run` (`is_grouping`) WHERE is_grouping = 1 AND finished_at IS NULL;