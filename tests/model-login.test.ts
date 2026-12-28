import { afterEach, beforeEach, expect, it, vi } from "vitest"

const fs = vi.hoisted(() => ({
  open: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  rename: vi.fn(),
  chmod: vi.fn(),
  unlink: vi.fn(),
}))
const close = vi.hoisted(() => vi.fn())
vi.mock("node:fs/promises", () => fs)
vi.mock("node:readline/promises", () => ({
  createInterface: () => ({ close }),
}))
vi.mock("@earendil-works/pi-ai/providers/openai", () => ({
  openaiProvider: vi.fn(),
}))
vi.mock("@earendil-works/pi-ai/models", () => ({
  createModels: ({
    credentials,
  }: {
    credentials: { modify: (id: string, fn: () => unknown) => Promise<unknown> }
  }) => ({
    setProvider: vi.fn(),
    login: async () =>
      credentials.modify("openai", () => ({ token: "synthetic-token" })),
  }),
}))

const temporary = { writeFile: vi.fn(), close: vi.fn() }
const env = ".env"
const device = ".agent-device-id.local"
const existing = "KEEP=value\nOPENAI_CREDENTIAL='old'\n"
const failure = (code: string) => Object.assign(new Error(code), { code })
const login = () => import("../scripts/model-login")

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  fs.open.mockResolvedValue(temporary)
  vi.spyOn(console, "log").mockImplementation(() => {})
  fs.readFile.mockImplementation(async (path: string) =>
    path === device ? "fixture-device" : existing
  )
})
afterEach(() => vi.restoreAllMocks())

it.each([
  [device, "EIO"],
  [env, "EACCES"],
])("preserves %s on %s", async (file, code) => {
  fs.readFile.mockImplementation(async (path: string) => {
    if (path === file) throw failure(code)
    return "fixture-device"
  })
  await expect(login()).rejects.toMatchObject({ code })
  expect(fs.open).not.toHaveBeenCalled()
  expect(fs.writeFile).not.toHaveBeenCalled()
  expect(fs.rename).not.toHaveBeenCalled()
  expect(console.log).not.toHaveBeenCalled()
})

it("privately replaces only the credential and keeps the existing device", async () => {
  await login()
  expect(fs.writeFile).not.toHaveBeenCalled()
  const path = fs.open.mock.calls[0]![0]
  expect(path).toMatch(/^\.env\..+\.tmp$/)
  expect(fs.open).toHaveBeenCalledWith(path, "wx", 0o600)
  expect(temporary.writeFile).toHaveBeenCalledWith(
    `KEEP=value\nOPENAI_CREDENTIAL='{"token":"synthetic-token"}'\n`
  )
  expect(temporary.close).toHaveBeenCalledOnce()
  expect(fs.rename).toHaveBeenCalledWith(path, env)
  expect(console.log).toHaveBeenCalledOnce()
  expect(vi.mocked(console.log).mock.calls.flat().join(" ")).not.toContain(
    "synthetic-token"
  )
  expect(close).toHaveBeenCalledOnce()
})

it("creates private files only for missing paths", async () => {
  fs.readFile.mockRejectedValue(failure("ENOENT"))
  await login()
  expect(fs.writeFile).toHaveBeenCalledWith(device, expect.any(String), {
    mode: 0o600,
    flag: "wx",
  })
  expect(fs.rename).toHaveBeenCalledWith(
    expect.stringMatching(/^\.env\..+\.tmp$/),
    env
  )
})

it.each(["write", "rename"])(
  "keeps the existing file when %s fails",
  async (step) => {
    const operation = step === "write" ? temporary.writeFile : fs.rename
    operation.mockRejectedValue(failure("EIO"))
    await expect(login()).rejects.toMatchObject({ code: "EIO" })
    expect(temporary.close).toHaveBeenCalledOnce()
    if (step === "write") expect(fs.rename).not.toHaveBeenCalled()
    expect(fs.unlink).toHaveBeenCalledWith(fs.open.mock.calls[0]![0])
    expect(console.log).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
  }
)
