import { PGlite } from "@electric-sql/pglite";
import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("enrolls eligible households once and respects later pauses", async () => {
  const db = new PGlite();
  const id = (i: number) => `00000000-0000-4000-8000-00000000000${i}`;
  const count = async () =>
    (await db.query("select * from schedule_agreement_households")).rows.length;
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema schedule_private;
      revoke all on schema schedule_private from public;
      create table families(id uuid primary key);
      create table family_users(family_id uuid references families, user_id uuid, role text);
      create table schedule_agreement_households(family_id uuid primary key references families on delete cascade);
      insert into families values ('${id(1)}'), ('${id(2)}'), ('${id(3)}');
      insert into schedule_agreement_households values ('${id(1)}');
      insert into family_users values ('${id(1)}',gen_random_uuid(),'owner'),
        ('${id(2)}',gen_random_uuid(),'editor'), ('${id(3)}',gen_random_uuid(),'viewer');
    `);
    const file = "0113_schedule_enrollment.sql";
    const tracked = "drizzle/migrations/" + file;
    const sql = readFileSync(existsSync(tracked) ? tracked : "drizzle/unapplied/" + file, "utf8");
    await db.exec("BEGIN;" + sql + "COMMIT;");
    expect(await count()).toBe(2);
    expect(
      (await db.query("select family_id from schedule_private.enrollments where pilot")).rows,
    ).toEqual([{ family_id: id(1) }]);
    await db.exec(`
      update family_users set role='editor' where family_id='${id(3)}';
      insert into families values ('${id(4)}');
      grant insert on family_users to authenticated;
      set role authenticated;
      insert into family_users values ('${id(4)}',gen_random_uuid(),'owner');
      reset role;
    `);
    expect(await count()).toBe(4);
    await db.exec(`
      delete from schedule_agreement_households where family_id='${id(4)}';
      insert into family_users values ('${id(4)}',gen_random_uuid(),'editor');
    `);
    expect(await count()).toBe(3);
    for (const role of ["anon", "authenticated", "service_role"]) {
      const { rows } =
        await db.query(`select has_table_privilege('${role}','schedule_private.enrollments','INSERT,UPDATE,DELETE,SELECT') as access,
        has_function_privilege('${role}','schedule_private.enroll_schedule_household()','EXECUTE') as invoke`);
      expect(rows).toEqual([{ access: false, invoke: false }]);
    }
  } finally {
    await db.close();
  }
}, 20000);
