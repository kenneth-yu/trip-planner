CREATE TABLE "attention_seen" (
	"trip_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"seen_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attention_seen_trip_id_user_id_seen_key_pk" PRIMARY KEY("trip_id","user_id","seen_key")
);
--> statement-breakpoint
ALTER TABLE "attention_seen" ADD CONSTRAINT "attention_seen_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attention_seen" ADD CONSTRAINT "attention_seen_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;