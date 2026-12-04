ALTER TABLE "item_private" ADD COLUMN "added_by" uuid;--> statement-breakpoint
ALTER TABLE "item_private" ADD CONSTRAINT "item_private_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "item_private" SET "added_by" = "items"."created_by" FROM "items" WHERE "items"."id" = "item_private"."item_id";