import { DurableObject } from "cloudflare:workers"
import { Scope, Effect } from "effect"

import { activityRequest } from "../../src/activity/adapters/http"
import { activityEntries } from "../../src/activity/adapters/sqlite-entries"
import { submissionIdentity } from "../../src/conversations/domain"
import { nativeDatabase } from "./database"

const id = (i) => "00000000-0000-4000-8000-" + String(i).padStart(12, "0")
export class ActivityProbe extends DurableObject {
  // Read the native query cursor only after Drizzle drains its results.
  cursors = []
  db = nativeDatabase(
    {
      transactionSync: (fn) => this.ctx.storage.transactionSync(fn),
      sql: {
        exec: (...args) => {
          const cursor = this.ctx.storage.sql.exec(...args)
          if (args[0].includes("activity_facts")) this.cursors.push(cursor)
          return cursor
        },
      },
    },
    Scope.makeUnsafe()
  )
  async fetch(req) {
    const url = new URL(req.url)
    if (url.pathname === "/seed") {
      const n = Number(url.searchParams.get("n")),
        gap = Number(url.searchParams.get("gap"))
      this.ctx.storage.transactionSync(() => {
        for (let i = 0; i < n; i++) {
          const failed = gap > 0 && i % gap === 0,
            retry = gap > 0 && i % (2 * gap) === 1
          const text = "Summarize weekly activity " + (retry ? i - 1 : i)
          this.db.run(
            "INSERT INTO chat_turns(id,text,answer,status,creation,created_at) VALUES(?,?,?,?,?,?)",
            id(i),
            text,
            failed ? "" : "Synthetic answer. ".repeat(35),
            failed ? "failed" : "done",
            submissionIdentity(
              {
                operationId: id(i),
                text,
                ...(retry ? { retryOf: id(i - 1) } : {}),
              },
              undefined
            ),
            new Date(1700000000000 + i * 60000).toISOString()
          )
        }
      })
      return Response.json(true)
    }
    const bot = { id: "home", name: "Home" }
    this.cursors = []
    const response = await Effect.runPromise(
      activityRequest(
        {
          find: () => Effect.succeed(bot),
          connected: () => Effect.succeed(true),
          snapshot: (agent, query) =>
            activityEntries(this.db, agent, query, Date.now()).pipe(
              Effect.map((entries) => ({ entries, issues: [] }))
            ),
        },
        bot.id,
        req,
        "activity"
      )
    )
    response.headers.set(
      "X-Rows-Read",
      String(this.cursors.reduce((sum, c) => sum + c.rowsRead, 0))
    )
    this.cursors = []
    return response
  }
}
export default {
  fetch(req, env) {
    return new URL(req.url).pathname === "/health"
      ? new Response("ok")
      : env.PROBES.get(env.PROBES.idFromName("home")).fetch(req)
  },
}
