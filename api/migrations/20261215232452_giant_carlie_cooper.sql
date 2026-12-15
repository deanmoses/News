-- non-additive: drops `interest` and `exclusion`, whose rows the migration before this one copied to `reader_like` and `reader_dislike`. The running Worker reads neither.
DROP TABLE `exclusion`;--> statement-breakpoint
DROP TABLE `interest`;