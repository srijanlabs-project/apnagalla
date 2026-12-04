CREATE TABLE IF NOT EXISTS "coupon_holds" (
	"business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE cascade,
	"code" text NOT NULL,
	"invoice_id" text NOT NULL,
	"user_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "coupon_holds_business_id_code_invoice_id_pk" PRIMARY KEY("business_id","code","invoice_id")
);
