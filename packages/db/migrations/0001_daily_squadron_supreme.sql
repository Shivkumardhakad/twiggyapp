ALTER TABLE "confirmations" ADD COLUMN "reconfirm_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "prep_minutes" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "travel_minutes" integer;