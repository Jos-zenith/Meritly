/**
 * Supabase-shaped Postgres for tests, using PGlite (real PostgreSQL compiled to WASM).
 *
 * Reproduces the parts of Supabase that decide security:
 *   - roles anon / authenticated / service_role (service_role has BYPASSRLS)
 *   - auth.uid() reading the JWT `sub` claim from request.jwt.claim.sub, as PostgREST sets it
 *   - Supabase's default privileges: ALL on tables, sequences and functions in `public` granted to
 *     anon, authenticated and service_role, so RLS policies (and explicit revokes) are the ONLY barrier
 * Then it applies the real files in supabase/migrations in order.
 * Not reproduced: PostgREST itself, GoTrue, storage. Those are covered by code review, not these tests.
 */
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const MIGRATIONS = path.join(process.cwd(), "supabase", "migrations");

export const migrationFiles = () => fs.readdirSync(MIGRATIONS).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();

const BOOTSTRAP = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

export type Actor = "anon" | "service" | { user: string };

export class TestDb {
  private constructor(public db: PGlite) {}

  static async create(upTo?: string): Promise<TestDb> {
    const db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(BOOTSTRAP);
    const t = new TestDb(db);
    for (const f of migrationFiles()) {
      if (upTo && f > upTo) break;
      await t.migrate(f);
    }
    return t;
  }

  async migrate(file: string) {
    await this.db.exec(fs.readFileSync(path.join(MIGRATIONS, file), "utf8"));
  }

  /** Run `fn` as an actor, inside a transaction that is always rolled back unless `commit`. */
  async as<T>(actor: Actor, fn: (q: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>, opts: { commit?: boolean } = {}): Promise<T> {
    const role = actor === "anon" ? "anon" : actor === "service" ? "service_role" : "authenticated";
    const sub = typeof actor === "object" ? actor.user : "";
    return this.db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [sub]);
      await tx.exec(`set local role ${role}`);
      const q = async (sql: string, params: unknown[] = []) => (await tx.query<Record<string, unknown>>(sql, params)).rows;
      try {
        const out = await fn(q);
        if (!opts.commit) await tx.rollback();
        return out;
      } catch (e) {
        await tx.rollback();
        throw e;
      }
    });
  }

  /** Superuser query (setup only). */
  async sql(sql: string, params: unknown[] = []) {
    return (await this.db.query<Record<string, unknown>>(sql, params)).rows;
  }
}

export const U = {
  a: "00000000-0000-4000-8000-00000000000a",
  b: "00000000-0000-4000-8000-00000000000b",
};

export async function seedUsers(t: TestDb) {
  for (const [id, handle] of [[U.a, "alice"], [U.b, "bob"]] as const) {
    await t.sql(`insert into profiles (id, handle, hours_per_week) values ($1, $2, 8)`, [id, handle]);
    await t.sql(`insert into submissions (id, user_id, task_id, kind, answer, grading) values (gen_random_uuid(), $1, 't1_clean', 'sql', 'select 1', '{"passed":1}')`, [id]);
    await t.sql(`insert into evidence (user_id, competency, level, outcome, source_kind, reason, confidence) values ($1, 'sql.joins', 2, 'passed', 'sql', 'seed', 'high')`, [id]);
  }
}
