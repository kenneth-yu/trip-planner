CREATE TABLE "gmail_sync_connections" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"state" text DEFAULT 'ok' NOT NULL,
	"paused_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gmail_sync_events" (
	"trip_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"event_key" text NOT NULL,
	"version" text NOT NULL,
	"imported_item_id" uuid,
	"item_id" uuid,
	"state" text NOT NULL,
	CONSTRAINT "gmail_sync_events_trip_id_user_id_event_key_pk" PRIMARY KEY("trip_id","user_id","event_key")
);
--> statement-breakpoint
CREATE TABLE "gmail_sync_trips" (
	"trip_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_full_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gmail_sync_trips_trip_id_user_id_pk" PRIMARY KEY("trip_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "imported_items" ADD COLUMN "intent" text DEFAULT 'add' NOT NULL;--> statement-breakpoint
ALTER TABLE "gmail_sync_connections" ADD CONSTRAINT "gmail_sync_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_sync_events" ADD CONSTRAINT "gmail_sync_events_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_sync_events" ADD CONSTRAINT "gmail_sync_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_sync_events" ADD CONSTRAINT "gmail_sync_events_imported_item_id_imported_items_id_fk" FOREIGN KEY ("imported_item_id") REFERENCES "public"."imported_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_sync_events" ADD CONSTRAINT "gmail_sync_events_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_sync_trips" ADD CONSTRAINT "gmail_sync_trips_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_sync_trips" ADD CONSTRAINT "gmail_sync_trips_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gmail_sync_events_user_idx" ON "gmail_sync_events" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "gmail_sync_trips_user_idx" ON "gmail_sync_trips" USING btree ("user_id");