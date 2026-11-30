CREATE TABLE "formats" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"source_url" text,
	"source_platform" text DEFAULT 'other' NOT NULL,
	"source_asset_id" text,
	"source_meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"spec" jsonb,
	"status" text DEFAULT 'analyzing' NOT NULL,
	"error" text,
	"is_public" boolean DEFAULT false NOT NULL,
	"uses_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "productions" ADD COLUMN "format_id" text;--> statement-breakpoint
ALTER TABLE "formats" ADD CONSTRAINT "formats_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "formats_user_idx" ON "formats" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "formats_public_idx" ON "formats" USING btree ("is_public","uses_count");--> statement-breakpoint
CREATE INDEX "productions_public_idx" ON "productions" USING btree ("is_public","updated_at");