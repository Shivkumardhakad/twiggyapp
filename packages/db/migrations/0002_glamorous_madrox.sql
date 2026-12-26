CREATE TABLE "daily_spend" (
	"day" text PRIMARY KEY NOT NULL,
	"micro_usd" integer NOT NULL,
	CONSTRAINT "spend_nonnegative" CHECK ("daily_spend"."micro_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "card" jsonb;