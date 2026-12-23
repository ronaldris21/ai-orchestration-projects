CREATE TYPE "public"."pref_date_format" AS ENUM('MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD');--> statement-breakpoint
CREATE TYPE "public"."pref_duration_format" AS ENUM('full', 'compact', 'decimal');--> statement-breakpoint
CREATE TYPE "public"."pref_time_format" AS ENUM('12h', '24h');--> statement-breakpoint
CREATE TYPE "public"."pref_week_start" AS ENUM('monday', 'sunday', 'saturday');--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "week_start" "pref_week_start" DEFAULT 'monday' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "date_format" "pref_date_format" DEFAULT 'MM/DD/YYYY' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "time_format" "pref_time_format" DEFAULT '12h' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "duration_format" "pref_duration_format" DEFAULT 'full' NOT NULL;