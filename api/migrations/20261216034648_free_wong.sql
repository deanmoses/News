-- non-additive: drops `about_reader`, `reader_like` and `reader_dislike`, whose rows the migration before this one copied to `about_user`, `user_like` and `user_dislike`. The running Worker reads none of them.
DROP TABLE `about_reader`;--> statement-breakpoint
DROP TABLE `reader_dislike`;--> statement-breakpoint
DROP TABLE `reader_like`;