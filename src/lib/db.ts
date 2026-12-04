import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database as GeneratedDatabase } from "./database.types";
import { env } from "./env";

/* The one database client: the server is the only Supabase
   client there is, it holds the secret key, and no browser ever sees a key.
   RLS is on with zero policies, so this key is also the only thing that can
   read anything — the tenant isolation is `authz.ts`, not RLS. */

// PostgreSQL function arguments are nullable; Supabase's generator cannot
// express that. Word clouds intentionally send SQL NULL as their choice mode.
type SurveyWrites = "create_survey" | "update_survey" | "api_create_survey";
type Functions = GeneratedDatabase["public"]["Functions"];
type Database = Omit<GeneratedDatabase, "public"> & { public: Omit<GeneratedDatabase["public"], "Functions"> & {
  Functions: Omit<Functions, SurveyWrites | "close_room"> & { [K in SurveyWrites]: Omit<Functions[K], "Args"> & {
    Args: Omit<Functions[K]["Args"], "p_mode"> & { p_mode: string | null }
  } } & { close_room: Omit<Functions["close_room"], "Args"> & {
    Args: Omit<Functions["close_room"]["Args"], "p_recipient_hash"> & { p_recipient_hash: string | null }
  } }
} };
let client: SupabaseClient<Database> | null = null;

export function db(): SupabaseClient<Database> {
  if (!client) {
    const { SUPABASE_URL, SUPABASE_SECRET_KEY } = env();
    client = createClient<Database>(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: { persistSession: false },
      // Next patches `fetch` with a data cache. A live room is the one thing
      // that must never be served from one: two people reading the same code a
      // second apart are two different requests with two different answers.
      // (`2026-08-27`, building `004`: without this, a question asked was
      // missing from the very next render.)
      global: {
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          fetch(input, { ...init, cache: "no-store" }),
      },
    });
  }
  return client;
}

/** Postgres raised one of our own exceptions (`join_room`, `cast_vote`). */
export function dbErrorMessage(error: { message?: string } | null): string | null {
  return error?.message ?? null;
}
