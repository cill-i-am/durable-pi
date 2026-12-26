import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

import { makeD1MigrationExecutor } from "@alchemy.run/cloudflare/D1/ApplyMigrations"
import { runMigrations } from "@alchemy.run/sql/Migrations"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { expect, it } from "vitest"

const directory = "./migrations/auth"
const versions = readdirSync(directory).sort()

// Use the pinned D1 migration runner. Only its SQL transport is local.
function authFixture() {
  const db = new DatabaseSync(":memory:")
  const executor = makeD1MigrationExecutor((sql) =>
    Effect.try({
      try: () => {
        const results = /^\s*(select|pragma)\b/i.test(sql)
          ? db.prepare(sql).all()
          : db.exec(sql)
        return { result: [{ success: true, results }] }
      },
      catch: (cause) => String(cause),
    })
  )
  const migrate = (dir = directory) =>
    Effect.runPromise(
      runMigrations({
        input: { dir },
        stamped: {},
        withExecutor: (apply) => apply(executor),
      }).pipe(Effect.provide(NodeServices.layer))
    )
  const history = () =>
    db
      .prepare("SELECT name FROM __alchemy_migrations ORDER BY id")
      .all()
      .map((row) => row.name)
  return { db, migrate, history }
}

it("creates the auth schema and replays its committed D1 history without new writes", async ({
  onTestFinished,
}) => {
  const { db, migrate, history } = authFixture()
  onTestFinished(() => db.close())
  await migrate()
  expect(history()).toEqual(versions)
  expect(db.prepare("SELECT * FROM passkey").all()).toEqual([])
  const changes = () => db.prepare("SELECT total_changes() AS n").get()
  const before = changes()
  await migrate()
  expect(changes()).toEqual(before)
  expect(history()).toEqual(versions)
})

it("preserves the owner and session on upgrade, fails on broken SQL and accepts an additive migration once", async ({
  onTestFinished,
}) => {
  const { db, migrate, history } = authFixture()
  const dir = mkdtempSync(join(tmpdir(), "durable-pi-auth-"))
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  for (const id of versions.filter((v) => v < "20261017194809_family_access")) {
    cpSync(join(directory, id), join(dir, id), { recursive: true })
  }
  await migrate(dir)
  db.exec(`
    INSERT INTO user(id,name,email,createdAt,updatedAt) VALUES ('owner','Test','owner@example.invalid',1,1);
    INSERT INTO session(id,expiresAt,token,createdAt,updatedAt,userId) VALUES ('s',10,'fixture',1,1,'owner');
  `)
  await migrate()
  expect(history()).toEqual(versions)
  cpSync(directory, dir, { recursive: true })
  const next = "20990101000000_fixture"
  const sql = join(dir, next, "migration.sql")
  mkdirSync(join(dir, next))
  writeFileSync(sql, "ALTER TABLE missing ADD COLUMN fixture TEXT;")
  await expect(migrate(dir)).rejects.toThrow(/missing/)
  expect(history()).toEqual(versions)
  writeFileSync(sql, "ALTER TABLE session ADD COLUMN fixture TEXT;")
  await migrate(dir)
  await migrate(dir)
  expect(history()).toEqual([...versions, next])
  expect(db.prepare("SELECT userId,role FROM member").all()).toEqual([
    { userId: "owner", role: "owner" },
  ])
  expect(db.prepare("SELECT userId,token,fixture FROM session").all()).toEqual([
    { userId: "owner", token: "fixture", fixture: null },
  ])
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([])
})
