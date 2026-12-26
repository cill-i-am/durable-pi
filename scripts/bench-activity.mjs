import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"

const requireRuntime = createRequire(import.meta.url)
const { build, stop: stopEsbuild } = requireRuntime("esbuild")
const workerd = requireRuntime("workerd")
const directory = await mkdtemp(join(tmpdir(), "durable-pi-activity-"))
const server = createServer()
await new Promise((done) => server.listen(0, "127.0.0.1", done))
const port = server.address().port
await new Promise((done) => server.close(done))
const origin = `http://127.0.0.1:${port}`
let child,
  output = ""
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const stop = async () => {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const stopped = new Promise((done) => child.once("exit", done))
  child.kill("SIGKILL")
  await stopped
}
const start = async () => {
  child = spawn(
    workerd.default,
    ["serve", "--experimental", "-I/", "fixture.capnp"],
    {
      cwd: directory,
      stdio: ["ignore", "pipe", "pipe"],
    }
  )
  child.stdout.on("data", (data) => {
    output += data
  })
  child.stderr.on("data", (data) => {
    output += data
  })
  for (let n = 0; n < 80; n++) {
    if (child.exitCode !== null) throw new Error(output)
    try {
      if ((await fetch(`${origin}/health`)).ok) return
    } catch {}
    await sleep(100)
  }
  throw new Error(`workerd did not start: ${output}`)
}
const request = async (path) => {
  const response = await fetch(`${origin}${path}`)
  assert.equal(response.status, 200, await response.clone().text())
  return response.json()
}
try {
  await mkdir(join(directory, "storage"))
  await build({
    entryPoints: [resolve("tests/runtime/bench-activity.mjs")],
    outfile: join(directory, "worker.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "es2022",
    external: ["cloudflare:*", "node:*"],
    logLevel: "error",
  })
  await stopEsbuild()
  const schema = join(
    dirname(requireRuntime.resolve("workerd")),
    "..",
    "workerd.capnp"
  )
  await writeFile(
    join(directory, "fixture.capnp"),
    `using Workerd = import ${JSON.stringify(schema)};
const config :Workerd.Config = (
  services = [
    (name = "fixture", worker = (
      compatibilityDate = ${JSON.stringify(workerd.compatibilityDate)}, compatibilityFlags = ["nodejs_compat", "enable_request_signal"],
      modules = [(name = "worker.mjs", esModule = embed "worker.mjs")],
      bindings = [(name = "PROBES", durableObjectNamespace = (className = "ActivityProbe"))],
      durableObjectNamespaces = [(className = "ActivityProbe", uniqueKey = "activity-probe", enableSql = true)],
      durableObjectStorage = (localDisk = "storage")
    )),
    (name = "storage", disk = (path = "storage", writable = true))
  ],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "fixture")]
);`
  )
  await start()

  const [n = 5000, gap = 50] = process.argv.slice(2).map(Number)
  assert(Number.isInteger(n) && n > 0 && n <= 20000)
  assert(Number.isInteger(gap) && (gap === 0 || gap >= 2))
  await request("/seed?n=" + n + "&gap=" + gap)
  for (const filter of ["attention", "all", "running"]) {
    const times = []
    let rowsRead
    const failed = (i) =>
      gap > 0 && i % gap === 0 && (i % (2 * gap) !== 0 || i + 1 === n)
    const expected = Array.from({ length: n }, (_, i) => n - 1 - i)
      .filter((i) => filter === "all" || (filter === "attention" && failed(i)))
      .slice(0, 40)
    for (let i = 0; i < 21; i++) {
      const t = performance.now()
      const response = await fetch(origin + "/activity?filter=" + filter)
      assert.equal(response.status, 200)
      const page = await response.json()
      times.push(performance.now() - t)
      rowsRead = Number(response.headers.get("X-Rows-Read"))
      assert(rowsRead > 0)
      assert.deepEqual(page.unavailable, [])
      assert.deepEqual(
        page.entries.map((entry) => Number(entry.reference.slice(-12))),
        expected
      )
      assert.deepEqual(
        page.entries.map((entry) => entry.attention),
        expected.map(failed)
      )
    }
    const cold = times.shift()
    times.sort((a, b) => a - b)
    console.log({
      n,
      gap,
      filter,
      count: expected.length,
      rowsRead,
      cold,
      p50: times[9],
      p95: times[18],
    })
  }
} catch (error) {
  console.error(output)
  throw error
} finally {
  await stop()
  await rm(directory, { recursive: true, force: true })
}
