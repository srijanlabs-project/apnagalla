CREATE TABLE IF NOT EXISTS "ai_wallets" (
	"owner_user_id" uuid PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"free_month" text DEFAULT '' NOT NULL,
	"free_halves" integer DEFAULT 0 NOT NULL,
	"free_granted_halves" integer DEFAULT 0 NOT NULL,
	"bonus_halves" integer DEFAULT 0 NOT NULL,
	"paid_halves" integer DEFAULT 0 NOT NULL,
	"welcome_given" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"paused_at" timestamp with time zone,
	"paused_detail" jsonb,
	"spike_ok" jsonb,
	"staff_rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"staff_test" boolean DEFAULT false NOT NULL,
	"low_notice_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"business_id" uuid,
	"kind" text NOT NULL,
	"pool" text NOT NULL,
	"halves" integer NOT NULL,
	"call_id" uuid,
	"payment_id" uuid,
	"actor_user_id" uuid,
	"add_type" text,
	"reason" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_ledger_owner_at" ON "ai_ledger" USING btree ("owner_user_id","at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"business_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"feature" text NOT NULL,
	"model" text,
	"tokens" jsonb,
	"cost_centi_paise" integer DEFAULT 0 NOT NULL,
	"halves" integer DEFAULT 0 NOT NULL,
	"result" text NOT NULL,
	"request_id" text,
	"session_id" uuid,
	"device" text,
	"platform" text,
	"app_version" text,
	"ip" text,
	"error" text,
	"output" jsonb,
	"input_kept" boolean DEFAULT false NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_calls_owner_at" ON "ai_calls" USING btree ("owner_user_id","at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_calls_business_at" ON "ai_calls" USING btree ("business_id","at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_inputs" (
	"call_id" uuid PRIMARY KEY NOT NULL,
	"media_type" text,
	"data" bytea,
	"text" text,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"price_paise" integer NOT NULL,
	"keep_input" boolean NOT NULL,
	"device" text,
	"ip" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_consents_owner_user" ON "ai_consents" USING btree ("owner_user_id","user_id","at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_credit_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"credits" integer NOT NULL,
	"add_type" text NOT NULL,
	"reason" text NOT NULL,
	"payment_ref" text,
	"amount_paise" integer,
	"requested_by" uuid NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "platform_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "team_members" (
	"phone" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"partner_code" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "admin_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"actor_phone" text NOT NULL,
	"action" text NOT NULL,
	"business_id" uuid,
	"owner_user_id" uuid,
	"detail" jsonb,
	"ip" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_actions_at" ON "admin_actions" USING btree ("at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_actions_actor" ON "admin_actions" USING btree ("actor_user_id","at");
