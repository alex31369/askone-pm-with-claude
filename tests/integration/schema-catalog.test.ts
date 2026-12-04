import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database, Json } from "@/lib/database.types";
import { REASON_TO_SKIP, SERVER, publicClient, publicKeyPreflight } from "./support/project";
import { LEGACY_GRANTED_FUNCTIONS, LEGACY_GRANTED_TABLES, LEGACY_GRANTED_VIEWS } from "./support/legacy-public-grants";

// Real: the already-applied development PostgreSQL catalogs, through a fixed
// read-only metadata RPC. Fake: no Clerk session or application fixtures. No
// migrations, arbitrary SQL, catalog modifications or application reads here.
// Replace this one RPC locally until the owner regenerates after migration 3;
// Omit avoids a collision when Database already contains an older declaration.
type CatalogDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Functions"> & {
    Functions: Omit<Database["public"]["Functions"], "schema_catalog"> & {
      schema_catalog: { Args: Record<string, never>; Returns: Json };
    };
  };
};
const CATALOG = SERVER as unknown as SupabaseClient<CatalogDatabase>;

type Role = "anon" | "authenticated" | "service_role";
type TablePrivilege = "select" | "insert" | "update" | "delete" | "truncate" | "references" | "trigger";
type ColumnPrivilege = "select" | "insert" | "update" | "references";
type RelationFact = {
  name: string; kind: "r" | "p" | "v" | "m" | "f"; owner: string;
  rls: boolean; policyCount: number; securityInvoker: boolean;
  publicPrivileges: string[]; publicColumnPrivileges: string[];
  privileges: Record<Role, Record<TablePrivilege, boolean>>;
  columnPrivileges: Record<Role, Record<ColumnPrivilege, boolean>>;
};
type ColumnFact = { table: string; name: string; notNull: boolean; type: string; default: string | null };
type ConstraintFact = {
  table: string; name: string; kind: string; validated: boolean; columns: string[];
  referenceSchema: string | null; referenceTable: string | null; referenceColumns: string[];
  deleteAction: string | null; matchType: string | null; definition: string;
  deferrable: boolean; initiallyDeferred: boolean;
};
type IndexFact = { table: string; name: string; unique: boolean; valid: boolean; columns: string[]; predicate: string | null };
type TriggerFact = {
  table: string; name: string; enabled: string; internal: boolean; constraint: boolean;
  deferrable: boolean; initiallyDeferred: boolean; eventBits: number; functionSchema: string; functionName: string;
};
type FunctionFact = {
  signature: string; kind: string; owner: string; securityDefiner: boolean; volatility: string; settings: string[];
  argumentNames: string[]; argumentCount: number; defaultCount: number; defaults: string | null;
  result: string; publicExecute: boolean; execute: Record<Role, boolean>;
};
type DefaultPrivilegeFact = {
  owner: string; objectType: "r" | "f"; globalConfigured: boolean; schemaConfigured: boolean;
  publicPrivileges: string[]; privileges: Record<Role, string[]>;
};
type Catalog = {
  relations: RelationFact[]; columns: ColumnFact[]; constraints: ConstraintFact[];
  indexes: IndexFact[]; triggers: TriggerFact[]; functions: FunctionFact[];
  defaultPrivileges: DefaultPrivilegeFact[];
};

const TABLES = ["zoom_start_usage", "zoom_keep_tickets", "zoom_host_handoffs", "meet_sign_ins", "job_runs", "mcp_calls", "ai_moderation_usage", "api_tokens", "participant_name_blocks", "rooms", "participants", "surveys", "survey_options", "survey_answers", "survey_text_answers"] as const;
const NEW_TABLES = ["zoom_start_usage", "zoom_keep_tickets", "zoom_host_handoffs", "meet_sign_ins", "job_runs", "mcp_calls", "ai_moderation_usage", "api_tokens", "participant_name_blocks", "surveys", "survey_options", "survey_answers", "survey_text_answers"] as const;
const PRIVILEGES: TablePrivilege[] = ["select", "insert", "update", "delete", "truncate", "references", "trigger"];
const COLUMN_PRIVILEGES: ColumnPrivilege[] = ["select", "insert", "update", "references"];
const NOT_NULL = [
  ["zoom_start_usage", "request_id"], ["zoom_start_usage", "day"], ["zoom_start_usage", "user_day_hash"], ["zoom_start_usage", "ip_day_hash"],
  ["zoom_keep_tickets", "token_hash"], ["zoom_keep_tickets", "workspace_id"], ["zoom_keep_tickets", "expires_at"],
  ["job_runs", "job"], ["job_runs", "slot"],
  ["survey_text_answers", "survey_id"], ["survey_text_answers", "participant_id"], ["survey_text_answers", "room_id"],
  ["survey_text_answers", "kind"], ["survey_text_answers", "body"], ["survey_text_answers", "status"], ["survey_text_answers", "created_at"],
  ["rooms", "created_at"],
  ["surveys", "id"], ["surveys", "room_id"], ["surveys", "question"], ["surveys", "kind"],
  ["surveys", "results_public"], ["surveys", "status"], ["surveys", "position"], ["surveys", "created_at"],
  ["survey_options", "id"], ["survey_options", "survey_id"], ["survey_options", "position"], ["survey_options", "label"],
  ["survey_answers", "survey_id"], ["survey_answers", "participant_id"], ["survey_answers", "option_id"],
  ["survey_answers", "room_id"], ["survey_answers", "mode"], ["survey_answers", "created_at"],
] as const;
const CONSTRAINTS = [
  ["workspaces", "workspaces_owner_matches_kind", "c"],
  ["zoom_start_usage", "zoom_start_usage_pkey", "p"], ["zoom_start_usage", "zoom_start_usage_workspace_id_fkey", "f"],
  ["zoom_keep_tickets", "zoom_keep_tickets_pkey", "p"], ["zoom_keep_tickets", "zoom_keep_tickets_workspace_id_fkey", "f"],
  ["zoom_keep_tickets", "zoom_keep_tickets_workspace_id_key", "u"], ["zoom_keep_tickets", "zoom_keep_tickets_expiry_check", "c"],
  ["job_runs", "job_runs_pkey", "p"],
  ["surveys", "surveys_id_room_kind_key", "u"], ["survey_text_answers", "survey_text_answers_pkey", "p"],
  ["survey_text_answers", "survey_text_answers_survey_room_kind_fkey", "f"], ["survey_text_answers", "survey_text_answers_participant_room_fkey", "f"],
  ["survey_text_answers", "survey_text_answers_kind_check", "c"], ["survey_text_answers", "survey_text_answers_status_check", "c"], ["survey_text_answers", "survey_text_answers_body_check", "c"],
  ["surveys", "surveys_kind_shape_check", "c"], ["surveys", "surveys_rating_labels_check", "c"],
  ["surveys", "surveys_correct_option_fkey", "f"], ["survey_options", "survey_options_score_check", "c"],
  ["rooms", "rooms_status_check", "c"], ["rooms", "rooms_opened_matches_status", "c"], ["rooms", "rooms_starts_pair_check", "c"],
  ["participants", "participants_id_room_key", "u"],
  ["surveys", "surveys_pkey", "p"], ["surveys", "surveys_room_id_fkey", "f"],
  ["surveys", "surveys_question_check", "c"], ["surveys", "surveys_mode_check", "c"],
  ["surveys", "surveys_status_check", "c"], ["surveys", "surveys_launched_check", "c"],
  ["surveys", "surveys_closed_check", "c"], ["surveys", "surveys_id_room_key", "u"], ["surveys", "surveys_id_mode_key", "u"],
  ["survey_options", "survey_options_pkey", "p"], ["survey_options", "survey_options_survey_id_fkey", "f"],
  ["survey_options", "survey_options_label_check", "c"], ["survey_options", "survey_options_position_key", "u"],
  ["survey_options", "survey_options_label_key", "u"], ["survey_options", "survey_options_id_survey_key", "u"],
  ["survey_answers", "survey_answers_pkey", "p"], ["survey_answers", "survey_answers_survey_room_fkey", "f"],
  ["survey_answers", "survey_answers_participant_room_fkey", "f"], ["survey_answers", "survey_answers_survey_mode_fkey", "f"],
  ["survey_answers", "survey_answers_option_survey_fkey", "f"],
] as const;
const KEYS = [
  ["zoom_start_usage", "zoom_start_usage_pkey", ["request_id"]],
  ["zoom_keep_tickets", "zoom_keep_tickets_pkey", ["token_hash"]],
  ["zoom_keep_tickets", "zoom_keep_tickets_workspace_id_key", ["workspace_id"]],
  ["job_runs", "job_runs_pkey", ["job", "slot"]],
  ["surveys", "surveys_id_room_kind_key", ["id", "room_id", "kind"]],
  ["survey_text_answers", "survey_text_answers_pkey", ["survey_id", "participant_id"]],
  ["participants", "participants_id_room_key", ["id", "room_id"]],
  ["surveys", "surveys_pkey", ["id"]],
  ["surveys", "surveys_id_room_key", ["id", "room_id"]],
  ["surveys", "surveys_id_mode_key", ["id", "mode"]],
  ["survey_options", "survey_options_pkey", ["id"]],
  ["survey_options", "survey_options_position_key", ["survey_id", "position"]],
  ["survey_options", "survey_options_label_key", ["survey_id", "label"]],
  ["survey_options", "survey_options_id_survey_key", ["id", "survey_id"]],
  ["survey_answers", "survey_answers_pkey", ["survey_id", "participant_id", "option_id"]],
] as const;
const FOREIGN_KEYS = [
  ["zoom_keep_tickets", "zoom_keep_tickets_workspace_id_fkey", ["workspace_id"], "workspaces", ["id"]],
  ["survey_text_answers", "survey_text_answers_survey_room_kind_fkey", ["survey_id", "room_id", "kind"], "surveys", ["id", "room_id", "kind"]],
  ["survey_text_answers", "survey_text_answers_participant_room_fkey", ["participant_id", "room_id"], "participants", ["id", "room_id"]],
  ["surveys", "surveys_room_id_fkey", ["room_id"], "rooms", ["id"]],
  ["survey_options", "survey_options_survey_id_fkey", ["survey_id"], "surveys", ["id"]],
  ["survey_answers", "survey_answers_survey_room_fkey", ["survey_id", "room_id"], "surveys", ["id", "room_id"]],
  ["survey_answers", "survey_answers_participant_room_fkey", ["participant_id", "room_id"], "participants", ["id", "room_id"]],
  ["survey_answers", "survey_answers_survey_mode_fkey", ["survey_id", "mode"], "surveys", ["id", "mode"]],
  ["survey_answers", "survey_answers_option_survey_fkey", ["option_id", "survey_id"], "survey_options", ["id", "survey_id"]],
] as const;
const PARTIAL_INDEXES = [
  ["workspaces", "workspaces_zoom_user_hash_key", ["zoom_user_hash"], "zoom_user_hash IS NOT NULL"],
  ["survey_options", "survey_options_score_key", ["survey_id", "score"], "score IS NOT NULL"],
  ["rooms", "rooms_request_key", ["workspace_id", "request_id"], "request_id IS NOT NULL"],
  ["surveys", "surveys_request_key", ["room_id", "request_id"], "request_id IS NOT NULL"],
  ["survey_answers", "survey_answers_single_key", ["survey_id", "participant_id"], "mode = 'single'"],
] as const;
const FUNCTIONS = [
  ["public.start_zoom_room(text,text,text,date,text,text,uuid,uuid)", "v"],
  ["public.zoom_host_panel(text,text)", "s"], ["public.close_zoom_room(text,uuid)", "v"],
  ["public.moderate_zoom_question(text,uuid,uuid,boolean)", "v"],
  ["public.issue_zoom_keep_ticket(text,uuid,text)", "v"], ["public.keep_zoom_rooms(text,uuid,integer)", "v"],
  ["public.expire_zoom_rooms(uuid)", "v"], ["public.run_zoom_expiry()", "v"],
  ["public.log_mcp_call(text,text,text,integer,text,integer,text,uuid,text,text,text,text,text)", "v"],
  ["public.normalize_survey_text(text)", "i"], ["public.check_survey_text_immutable()", "v"],
  ["public.answer_word_cloud(uuid,uuid,text)", "v"], ["public.hide_survey_text(uuid,uuid,uuid)", "v"],
  ["public.prepare_room(uuid,text,text,boolean,timestamp with time zone,uuid,integer,text,text,integer)", "v"],
  ["public.open_prepared_room(uuid,integer,integer,boolean)", "v"],
  ["public.update_prepared_room(uuid,text,timestamp with time zone,text)", "v"],
  ["public.update_room_name(uuid,text)", "v"],
  ["public.room_moderation_state(uuid)", "s"],
  ["public.set_room_moderation(uuid,boolean,text,text,integer)", "v"],
  ["public.open_room(uuid,text,text,integer,integer,boolean,uuid,boolean,text,integer)", "v"],
  ["public.duplicate_room(uuid,uuid,text,uuid,integer,integer)", "v"],
  ["public.ask_question(uuid,uuid,text,uuid,integer)", "v"],
  ["public.participant_name_block_expiry(uuid,text)", "s"],
  ["public.set_participant_name(uuid,uuid,text)", "v"],
  ["public.sanction_participant_name(uuid,uuid,text)", "v"],
  ["public.complete_ai_moderation(uuid,uuid,text,text,numeric)", "v"],
  ["public.release_ai_moderation(uuid,uuid)", "v"],
  ["public.delete_prepared_room(uuid)", "v"],
  ["public.create_survey(uuid,text,text,boolean,text[],uuid,text,integer[],integer,text,text)", "v"],
  ["public.update_survey(uuid,uuid,text,text,boolean,text[],text,integer[],integer,text,text)", "v"],
  ["public.set_survey_results_public(uuid,uuid,boolean)", "v"],
  ["public.launch_survey(uuid,uuid)", "v"], ["public.close_survey(uuid,uuid)", "v"], ["public.delete_survey(uuid,uuid)", "v"],
  ["public.answer_survey(uuid,uuid,uuid[])", "v"], ["public.survey_results(uuid,uuid)", "s"], ["public.room_report(uuid)", "s"],
  ["public.close_room(uuid,text)", "v"], ["public.public_room_snapshot(text,text,text,jsonb,integer,text)", "s"],
  ["public.question_feed(uuid,uuid,boolean,text,jsonb,integer,text)", "s"],
  ["public.check_survey_option_count()", "v"], ["public.schema_catalog()", "s"],
] as const;

// Parentheses and the implicit text cast are PostgreSQL pretty-printing, not a
// semantic part of these four simple predicates. All other text stays pinned.
function predicateText(value: string | null) {
  return value?.replaceAll("::text", "").replace(/[()]/g, "").replace(/\s+/g, " ").trim();
}

describe.skipIf(REASON_TO_SKIP)("011 deployed catalog guarantees", () => {
  let catalog: Catalog;
  beforeAll(async () => {
    const result = await CATALOG.rpc("schema_catalog", {});
    expect(result.error, "schema_catalog must exist: apply the third migration before running integration tests").toBeNull();
    expect(result.status, "service role can execute schema_catalog").toBe(200);
    expect(result.data, "schema_catalog returns one metadata object").not.toBeNull();
    catalog = result.data as unknown as Catalog;
  });

  function relation(name: string) {
    const fact = catalog.relations.find(row => row.name === name);
    expect(fact, `missing relation: public.${name}`).toBeDefined();
    return fact!;
  }
  function column(tableName: string, name: string) {
    const fact = catalog.columns.find(row => row.table === tableName && row.name === name);
    expect(fact, `011 missing column: ${tableName}.${name}`).toBeDefined();
    return fact!;
  }
  function constraint(tableName: string, name: string) {
    const fact = catalog.constraints.find(row => row.table === tableName && row.name === name);
    expect(fact, `011 missing constraint: ${tableName}.${name}`).toBeDefined();
    return fact!;
  }
  function procedure(signature: string) {
    const fact = catalog.functions.find(row => row.signature === signature);
    expect(fact, `011 missing exact function signature: ${signature}`).toBeDefined();
    return fact!;
  }

  it("returns the catalog collections, contains 011 objects and retains targeted structural checks", () => {
    expect(Object.keys(catalog).sort(), "catalog collection allowlist")
      .toEqual(["columns", "constraints", "defaultPrivileges", "functions", "indexes", "relations", "triggers"]);
    expect(catalog.relations.map(row => row.name), "required 011 relations")
      .toEqual(expect.arrayContaining([...TABLES]));
    expect(catalog.defaultPrivileges, "catalog observes creator defaults while hardening remains backlog debt")
      .toEqual(expect.any(Array));
    expect(catalog.columns.map(row => `${row.table}.${row.name}`).sort(), "catalog column allowlist")
      .toEqual([...NOT_NULL.map(([t, c]) => `${t}.${c}`), "workspaces.zoom_user_hash", "zoom_start_usage.workspace_id",
        "zoom_start_usage.created_at", "zoom_keep_tickets.created_at", "rooms.opened_at", "rooms.starts_at", "rooms.starts_tz",
        "surveys.mode", "surveys.correct_option_id", "surveys.rating_min_label", "surveys.rating_max_label", "survey_options.score"].sort());
    expect(catalog.constraints.map(row => `${row.table}.${row.name}`).sort(), "catalog constraint allowlist")
      .toEqual(CONSTRAINTS.map(([t, c]) => `${t}.${c}`).sort());
    expect(catalog.indexes.map(row => row.name).sort(), "catalog index allowlist")
      .toEqual([...PARTIAL_INDEXES.map(([, name]) => name), "surveys_correct_option_idx"].sort());
    expect(catalog.triggers.map(row => `${row.table}.${row.name}`).sort(), "catalog trigger allowlist")
      .toEqual(["survey_options.survey_options_count", "survey_text_answers.survey_text_answers_immutable", "surveys.surveys_options_count"]);
    expect(catalog.functions.map(row => row.signature), "required 011 function signatures")
      .toEqual(expect.arrayContaining(FUNCTIONS.map(([signature]) => signature)));
  });

  it("every public table keeps RLS and zero policies; every view uses invoker security", () => {
    for (const fact of catalog.relations) {
      if (fact.kind === "r" || fact.kind === "p") {
        expect(fact.rls, `RLS disabled: public.${fact.name}`).toBe(true);
        expect(fact.policyCount, `deny-all violated by a policy: public.${fact.name}`).toBe(0);
      } else if (fact.kind === "v" || fact.kind === "m") {
        expect(fact.securityInvoker, `view bypasses caller RLS: public.${fact.name}`).toBe(true);
      }
    }
  });

  it("pins legacy relation grants as debt and refuses grants on any new public relation", () => {
    const legacy = new Set<string>([...LEGACY_GRANTED_TABLES, ...LEGACY_GRANTED_VIEWS]);
    expect(catalog.relations.map(row => row.name), "legacy relation grant removal must update the ratchet")
      .toEqual(expect.arrayContaining([...legacy]));
    for (const name of LEGACY_GRANTED_TABLES) expect(relation(name).kind, `${name} remains a table`).toBe("r");
    for (const name of LEGACY_GRANTED_VIEWS) expect(relation(name).kind, `${name} remains a view`).toBe("v");
    for (const fact of catalog.relations) {
      expect(fact.publicPrivileges, `PUBLIC relation grant: ${fact.name}`).toEqual([]);
      expect(fact.publicColumnPrivileges, `PUBLIC column grant: ${fact.name}`).toEqual([]);
      for (const role of ["anon", "authenticated"] as const) {
        for (const privilege of PRIVILEGES) {
          expect(fact.privileges[role][privilege], `legacy grant ratchet: ${fact.name} ${role} ${privilege}`)
            .toBe(legacy.has(fact.name));
        }
        for (const privilege of COLUMN_PRIVILEGES) {
          expect(fact.columnPrivileges[role][privilege], `legacy column grant ratchet: ${fact.name} ${role} ${privilege}`)
            .toBe(legacy.has(fact.name));
        }
      }
    }
  });

  it.each(NEW_TABLES)("%s denies public privileges and grants the service role access", name => {
    const fact = relation(name);
    for (const role of ["anon", "authenticated"] as const) {
      for (const privilege of PRIVILEGES) {
        expect(fact.privileges[role][privilege], `011 public table privilege: ${name} ${role} ${privilege}`).toBe(false);
      }
    }
    for (const privilege of PRIVILEGES) {
      expect(fact.privileges.service_role[privilege], `011 missing service table privilege: ${name} ${privilege}`).toBe(true);
    }
  });

  it.each(NOT_NULL)("%s.%s keeps NOT NULL", (tableName, name) => {
    expect(column(tableName, name).notNull, `011 NOT NULL missing: ${tableName}.${name}`).toBe(true);
  });

  it("prepared room timestamps retain their nullability, SQL types and creation default", () => {
    for (const name of ["opened_at", "starts_at", "starts_tz"]) {
      expect(column("rooms", name).notNull, `011 optional timestamp field became required: rooms.${name}`).toBe(false);
    }
    for (const name of ["opened_at", "starts_at", "created_at"]) {
      expect(column("rooms", name).type, `011 timezone-aware timestamp changed: rooms.${name}`).toBe("timestamp with time zone");
    }
    expect(column("rooms", "starts_tz").type).toBe("text");
    expect(column("rooms", "created_at").default, "011 created_at default must remain now()").toBe("now()");
    expect(column("rooms", "opened_at").default, "011 open_room still relies on opened_at default now()").toBe("now()");
    expect(constraint("rooms", "rooms_starts_pair_check").columns, "Starts pair CHECK must bind both columns")
      .toEqual(["starts_at", "starts_tz"]);
  });

  it.each(CONSTRAINTS)("%s.%s exists, is %s, and validates existing rows", (tableName, name, kind) => {
    const fact = constraint(tableName, name);
    expect(fact.kind, `011 constraint kind changed: ${name}`).toBe(kind);
    expect(fact.validated, `011 constraint unvalidated: ${name}`).toBe(true);
  });

  it.each(KEYS)("%s.%s pins its exact key columns", (tableName, name, columns) => {
    expect(constraint(tableName, name).columns, `011 key columns changed: ${name}`).toEqual(columns);
  });

  it.each(FOREIGN_KEYS)("%s.%s pins ownership, target columns and cascading deletion", (tableName, name, columns, referencedTable, referencedColumns) => {
    const fact = constraint(tableName, name);
    expect(fact.columns, `011 foreign key local columns changed: ${name}`).toEqual(columns);
    expect(fact.referenceSchema, `011 foreign key crossed schema: ${name}`).toBe("public");
    expect(fact.referenceTable, `011 foreign key target changed: ${name}`).toBe(referencedTable);
    expect(fact.referenceColumns, `011 foreign key target columns changed: ${name}`).toEqual(referencedColumns);
    expect(fact.deleteAction, `011 cascade removed: ${name}`).toBe("c");
    expect(fact.matchType, `011 foreign key match mode changed: ${name}`).toBe("s");
  });

  /* Deleting a workspace, or the Zoom expiry deleting an anonymous room, must
     take everything people wrote with it: `/privacy` promises the deletion and
     the job runs unattended every 15 minutes. So every foreign key that points
     into the ownership tree cascades, read from the whole catalog rather than a
     list, and a new table keyed `set null` or `no action` fails here until
     someone records why. (`saas-authorization` threat-model.md, "prove the
     cascade"; `2026-11-07` adoption pass.) */
  it("cascades every foreign key into the ownership tree, so a deletion leaves no person-written row", () => {
    const tree = new Set(["workspaces", "rooms", "participants", "questions", "surveys", "survey_options"]);
    const keys = catalog.constraints.filter(row => row.kind === "f" && row.referenceSchema === "public" && tree.has(row.referenceTable ?? ""));
    expect(keys.length, "the catalog lists the ownership tree's foreign keys").toBeGreaterThan(FOREIGN_KEYS.length);
    // Each exception keeps no person-written content and says why it survives.
    const KEPT: Record<string, string> = {
      "zoom_start_usage.zoom_start_usage_workspace_id_fkey": "today's anonymous start quota outlives the workspace; it holds only keyed daily hashes",
      // `no action` (not `restrict`) is checked at the end of the statement:
      // deleting the room deletes the survey and its options together.
      "surveys.surveys_correct_option_fkey": "a quiz's answer key points inside its own survey; an option cannot vanish from under it",
    };
    const offenders = keys.filter(row => row.deleteAction !== "c" && !KEPT[`${row.table}.${row.name}`])
      .map(row => `${row.table}.${row.name} -> ${row.referenceTable} on delete ${row.deleteAction}`);
    expect(offenders, "a foreign key into the ownership tree that does not cascade").toEqual([]);
  });

  it("retains today's Zoom quota without retaining a deleted workspace identity", () => {
    expect(column("zoom_start_usage", "workspace_id").notNull).toBe(false);
    expect(constraint("zoom_start_usage", "zoom_start_usage_workspace_id_fkey")).toMatchObject({
      columns: ["workspace_id"], referenceSchema: "public", referenceTable: "workspaces", referenceColumns: ["id"],
      deleteAction: "n", matchType: "s",
    });
  });

  it.each(PARTIAL_INDEXES)("%s.%s stays a valid partial unique index", (tableName, name, columns, predicate) => {
    const fact = catalog.indexes.find(row => row.name === name);
    expect(fact, `011 missing partial unique index: ${name}`).toBeDefined();
    expect(fact!.table, `011 index moved to another table: ${name}`).toBe(tableName);
    expect(fact!.unique, `011 index lost uniqueness: ${name}`).toBe(true);
    expect(fact!.valid, `011 index is invalid: ${name}`).toBe(true);
    expect(fact!.columns, `011 partial index columns changed: ${name}`).toEqual(columns);
    expect(predicateText(fact!.predicate), `011 partial index predicate changed: ${name}`).toBe(predicate);
  });

  it("omits the retired one-live-survey index", () => {
    expect(catalog.indexes.map(row => row.name)).not.toContain("surveys_one_live_per_room");
  });

  it.each([
    ["surveys", "surveys_options_count", 21],
    ["survey_options", "survey_options_count", 29],
  ] as const)("%s.%s remains an enabled deferred constraint trigger", (tableName, name, eventBits) => {
    const fact = catalog.triggers.find(row => row.table === tableName && row.name === name);
    expect(fact, `011 missing deferred option-count trigger: ${name}`).toBeDefined();
    expect(fact!.enabled, `011 trigger disabled: ${name}`).toBe("O");
    expect(fact!.internal, `011 expected user constraint trigger: ${name}`).toBe(false);
    expect(fact!.constraint, `011 trigger stopped being a constraint: ${name}`).toBe(true);
    expect(fact!.deferrable, `011 trigger lost deferrability: ${name}`).toBe(true);
    expect(fact!.initiallyDeferred, `011 trigger is not initially deferred: ${name}`).toBe(true);
    expect(fact!.eventBits, `011 trigger events changed: ${name}`).toBe(eventBits);
    expect(fact!.functionSchema, `011 trigger function left public schema: ${name}`).toBe("public");
    expect(fact!.functionName, `011 trigger function changed: ${name}`).toBe("check_survey_option_count");
  });

  it.each(FUNCTIONS)("%s keeps invoker security, empty search_path, service-only ACL and volatility %s", (signature, volatility) => {
    const fact = procedure(signature);
    expect(fact.securityDefiner, `011 function became security definer: ${signature}`).toBe(false);
    expect(fact.settings.map(value => value.replaceAll('"', "")), `011 empty search_path missing: ${signature}`).toContain("search_path=");
    expect(fact.execute, `011 function grants changed: ${signature}`).toEqual({ anon: false, authenticated: false, service_role: true });
    expect(fact.volatility, `011 function volatility changed: ${signature}`).toBe(volatility);
  });
  it("cloud text immutability has an enabled before-update row trigger", () => {
    expect(catalog.triggers.find(row => row.name === "survey_text_answers_immutable")).toMatchObject({
      table: "survey_text_answers", enabled: "O", internal: false, eventBits: 19,
      functionSchema: "public", functionName: "check_survey_text_immutable",
    });
  });

  it("every public function is invoker and only the literal legacy debt retains public-role EXECUTE", () => {
    const legacy = new Set<string>(LEGACY_GRANTED_FUNCTIONS);
    expect(catalog.functions.map(row => row.signature), "legacy function grant removal must update the ratchet")
      .toEqual(expect.arrayContaining([...legacy]));
    for (const fact of catalog.functions) {
      expect(fact.securityDefiner, `public function became security definer: ${fact.signature}`).toBe(false);
      expect(fact.publicExecute, `PUBLIC function EXECUTE: ${fact.signature}`).toBe(false);
      for (const role of ["anon", "authenticated"] as const) {
        expect(fact.execute[role], `legacy EXECUTE ratchet: ${fact.signature} ${role}`).toBe(legacy.has(fact.signature));
      }
    }
  });

  it("prepare/update defaults preserve optional Starts and the old moderation-write signature is absent", () => {
    const prepare = procedure("public.prepare_room(uuid,text,text,boolean,timestamp with time zone,uuid,integer,text,text,integer)");
    expect(prepare.argumentCount, "prepare_room exact signature includes K2's trailing inputs").toBe(10);
    expect(prepare.argumentNames).toEqual(["p_workspace_id", "p_code", "p_name", "p_moderated", "p_starts_at", "p_request_id", "p_prepared_limit", "p_starts_tz", "p_moderation", "p_ai_allowance"]);
    expect(prepare.defaultCount, "prepare_room must default all six trailing parameters").toBe(6);
    expect(prepare.defaults, "prepare_room omitted Starts/request/quota/zone/moderation/AI defaults")
      .toBe("NULL::timestamp with time zone, NULL::uuid, NULL::integer, NULL::text, NULL::text, NULL::integer");
    expect(prepare.result, "prepare_room return type is unchanged").toBe("public.rooms");
    const update = procedure("public.update_prepared_room(uuid,text,timestamp with time zone,text)");
    expect(update.argumentCount).toBe(4);
    expect(update.argumentNames).toEqual(["p_room_id", "p_name", "p_starts_at", "p_starts_tz"]);
    expect(update.defaultCount, "update_prepared_room must default Starts and zone").toBe(2);
    expect(update.defaults, "update_prepared_room omitted Starts/zone defaults").toBe("NULL::timestamp with time zone, NULL::text");
    expect(update.result, "update_prepared_room return type is unchanged").toBe("public.rooms");
    expect(catalog.functions.some(fact => fact.signature === "public.update_prepared_room(uuid,text,boolean,timestamp with time zone,text)"),
      "prepared details must not bypass the separately confirmed moderation write").toBe(false);
  });

  it("J1a keeps correctness in the same survey and defers its composite key during draft replacement", () => {
    expect(column("surveys", "kind")).toMatchObject({ notNull: true, default: "'choice'::text" });
    for (const name of ["mode", "correct_option_id", "rating_min_label", "rating_max_label"]) expect(column("surveys", name).notNull).toBe(false);
    expect(column("survey_options", "score")).toMatchObject({ type: "integer", notNull: false });
    expect(constraint("surveys", "surveys_correct_option_fkey")).toMatchObject({
      columns: ["correct_option_id", "id"], referenceTable: "survey_options", referenceColumns: ["id", "survey_id"],
      deferrable: true, initiallyDeferred: true, deleteAction: "a",
    });
    expect(catalog.indexes.find(row => row.name === "surveys_correct_option_idx")).toMatchObject({
      columns: ["correct_option_id", "id"], valid: true, unique: false,
    });
    for (const name of ["create_survey", "update_survey"]) {
      const matches = catalog.functions.filter(row => row.signature.startsWith(`public.${name}(`));
      expect(matches).toHaveLength(1);
      expect(matches[0].argumentCount).toBe(11);
      expect(matches[0].defaultCount).toBe(name === "create_survey" ? 6 : 5);
    }
  });

  it("the catalog endpoint is a no-argument stable JSON read and repeating it has the same result", async () => {
    const fact = procedure("public.schema_catalog()");
    expect(fact.argumentCount, "catalog RPC cannot accept arbitrary SQL or identifiers").toBe(0);
    expect(fact.argumentNames).toEqual([]); expect(fact.defaultCount).toBe(0); expect(fact.defaults).toBeNull();
    expect(fact.result).toBe("jsonb");
    const second = await CATALOG.rpc("schema_catalog", {});
    expect(second.error, "repeated metadata read").toBeNull(); expect(second.data).toEqual(catalog);
  });
});

describe.skipIf(REASON_TO_SKIP)("011 catalog public execution", () => {
  beforeEach(async context => {
    if (!await publicKeyPreflight()) return context.skip();
  });
  it("refuses the public key despite reporting no application data", async () => {
    const anon = publicClient() as unknown as SupabaseClient<CatalogDatabase>;
    const denied = await anon.rpc("schema_catalog", {});
    expect(denied.error?.code, "schema_catalog must exist and deny public EXECUTE").toBe("42501");
    expect(denied.data).toBeNull();
  });
});
