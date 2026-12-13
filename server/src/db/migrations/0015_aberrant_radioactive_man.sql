CREATE TABLE "eval_agent_state" (
	"agent_id" uuid PRIMARY KEY NOT NULL,
	"dataset_version" integer DEFAULT 1 NOT NULL,
	"promoted_config" jsonb,
	"promoted_hash" text,
	"promoted_version" integer,
	"promoted_run_id" uuid,
	"promoted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "eval_case_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"run_id" uuid,
	"case_id" uuid,
	"case_ref" uuid NOT NULL,
	"agent_version" integer NOT NULL,
	"config_hash" text NOT NULL,
	"case_snapshot" jsonb NOT NULL,
	"status" text NOT NULL,
	"findings" jsonb,
	"dropped" jsonb,
	"grounded_count" integer,
	"dropped_count" integer,
	"tp" integer,
	"fp" integer,
	"fn" integer,
	"tn" integer,
	"recall" double precision,
	"precision" double precision,
	"score" jsonb,
	"error" text,
	"duration_ms" integer,
	"model" text NOT NULL,
	"cost_usd" double precision,
	"cost_unknown_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "eval_runs" DROP CONSTRAINT "eval_runs_case_id_eval_cases_id_fk";
--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "agent_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "state" text DEFAULT 'confirmed' NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "diff" text NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "pr_meta" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "context" jsonb;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "expectations" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "source_finding_id" uuid;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "source_review_id" uuid;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "source_file" text;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "content_changed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "workspace_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "agent_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "agent_version" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "config" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "config_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "promoted_hash_at_start" text;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "dataset_version" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "status" text NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "cases_total" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "cases_scored" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "cases_passed" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "tp" integer;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "fp" integer;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "fn" integer;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "tn" integer;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "invalid_citations" integer;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "started_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "eval_agent_state" ADD CONSTRAINT "eval_agent_state_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_case_results" ADD CONSTRAINT "eval_case_results_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_case_results" ADD CONSTRAINT "eval_case_results_run_id_eval_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."eval_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_case_results" ADD CONSTRAINT "eval_case_results_case_id_eval_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."eval_cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "eval_case_results_agent_case_idx" ON "eval_case_results" USING btree ("agent_id","case_ref","created_at");--> statement-breakpoint
CREATE INDEX "eval_case_results_run_idx" ON "eval_case_results" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "eval_case_results_single_pending_uq" ON "eval_case_results" USING btree ("agent_id") WHERE "eval_case_results"."run_id" IS NULL AND "eval_case_results"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "eval_cases" ADD CONSTRAINT "eval_cases_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD CONSTRAINT "eval_cases_source_finding_id_findings_id_fk" FOREIGN KEY ("source_finding_id") REFERENCES "public"."findings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD CONSTRAINT "eval_cases_source_review_id_reviews_id_fk" FOREIGN KEY ("source_review_id") REFERENCES "public"."reviews"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "eval_cases_source_uq" ON "eval_cases" USING btree ("agent_id","source_review_id","source_file") WHERE "eval_cases"."source_review_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "eval_cases_agent_state_idx" ON "eval_cases" USING btree ("agent_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "eval_runs_agent_running_uq" ON "eval_runs" USING btree ("agent_id") WHERE "eval_runs"."status" = 'running';--> statement-breakpoint
CREATE INDEX "eval_runs_agent_started_idx" ON "eval_runs" USING btree ("agent_id","started_at");--> statement-breakpoint
ALTER TABLE "eval_cases" DROP COLUMN "owner_kind";--> statement-breakpoint
ALTER TABLE "eval_cases" DROP COLUMN "owner_id";--> statement-breakpoint
ALTER TABLE "eval_cases" DROP COLUMN "input_diff";--> statement-breakpoint
ALTER TABLE "eval_cases" DROP COLUMN "input_files";--> statement-breakpoint
ALTER TABLE "eval_cases" DROP COLUMN "input_meta";--> statement-breakpoint
ALTER TABLE "eval_cases" DROP COLUMN "expected_output";--> statement-breakpoint
ALTER TABLE "eval_runs" DROP COLUMN "case_id";--> statement-breakpoint
ALTER TABLE "eval_runs" DROP COLUMN "ran_at";--> statement-breakpoint
ALTER TABLE "eval_runs" DROP COLUMN "actual_output";--> statement-breakpoint
ALTER TABLE "eval_runs" DROP COLUMN "pass";