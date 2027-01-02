import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("publishes only service-written hints for trusted members, including active linked caregivers", async () => {
  const db = new PGlite();
  const family = crypto.randomUUID(), other = crypto.randomUUID(), user = crypto.randomUUID();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE ROLE sandbox_exec BYPASSRLS;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT ON TABLES TO sandbox_exec;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${user}'::uuid $$;
      CREATE FUNCTION public.session_trusted() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.trusted')='yes' $$;
      CREATE TABLE families(id uuid primary key);
      CREATE TABLE family_users(id uuid, user_id uuid, family_id uuid, role text, family_member_id uuid);
      CREATE TABLE family_members(id uuid, family_id uuid, role text, active boolean, removed_at timestamptz);
      CREATE TABLE babysitter_access_profiles(family_user_id uuid,family_id uuid);
      GRANT USAGE ON SCHEMA auth TO authenticated;
      GRANT SELECT ON family_users,family_members,babysitter_access_profiles TO authenticated;
      INSERT INTO families VALUES ('${family}'), ('${other}');
      INSERT INTO family_users VALUES (gen_random_uuid(), '${user}', '${family}', 'owner',gen_random_uuid());
      CREATE PUBLICATION supabase_realtime;
    `);
    await db.transaction(tx=>tx.exec(readFileSync("drizzle/migrations/0115_google_import_signals.sql","utf8")));
    expect((await db.query("select tablename from pg_publication_tables where pubname='supabase_realtime'")).rows)
      .toEqual([{tablename:"google_import_signals"}]);
    for (const role of ["anon","sandbox_exec","authenticated"]) {
      const rights = await db.query("select has_table_privilege($1,'google_import_signals','select') as readable,has_table_privilege($1,'google_import_signals','insert,update,delete') as writable",[role]);
      expect(rights.rows[0]).toEqual({readable:role==="authenticated",writable:false});
    }
    await db.exec(`
      SET ROLE service_role;
      INSERT INTO google_import_signals(family_id,import_id,completed_at) VALUES ('${family}',gen_random_uuid(),now()), ('${other}',gen_random_uuid(),now());
      UPDATE google_import_signals SET import_id=gen_random_uuid() WHERE family_id='${family}';
      RESET ROLE;
    `);
    async function visible(trusted = true) {
      return db.transaction(async tx=>{
        await tx.exec(`set local role authenticated; set local test.trusted='${trusted ? "yes" : "no"}'`);
        return (await tx.query("select family_id from google_import_signals")).rows;
      });
    }
    expect(await visible()).toEqual([{family_id:family}]);
    expect(await visible(false)).toEqual([]);
    await db.exec("update family_users set role='viewer'");
    expect(await visible()).toEqual([]);
    await db.exec(`insert into family_members select family_member_id,family_id,'caregiver',true,null from family_users;
      insert into babysitter_access_profiles select id,family_id from family_users;`);
    expect(await visible()).toEqual([{family_id:family}]);
    await db.exec("update family_members set active=false");
    expect(await visible()).toEqual([]);
  } finally { await db.close(); }
}, 30000);
