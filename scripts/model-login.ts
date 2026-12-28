import { randomUUID } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { stdin, stdout } from "node:process"
import { createInterface } from "node:readline/promises"

import type { Credential, CredentialStore } from "@earendil-works/pi-ai"
import { createModels } from "@earendil-works/pi-ai/models"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"

import { readOptionalFile, saveModelCredential } from "./model-credential-file"

let stored: Credential | undefined
const credentials: CredentialStore = {
  read: async () => stored,
  list: async () =>
    stored ? [{ providerId: "openai", type: stored.type }] : [],
  modify: async (_id, fn) => {
    stored = await fn(stored)
    return stored
  },
  delete: async () => {
    stored = undefined
  },
}
const models = createModels({ credentials })
models.setProvider(openaiProvider())
const deviceFile = ".agent-device-id.local"
const existing = await readOptionalFile(deviceFile)
const deviceId = existing?.trim() ?? randomUUID()
if (existing === undefined)
  await writeFile(deviceFile, deviceId, { mode: 0o600, flag: "wx" })
const terminal = createInterface({ input: stdin, output: stdout })
try {
  await models.login(
    "openai",
    "oauth",
    {
      notify: (event) => {
        if (event.type === "auth_url")
          console.log(`Sign in in your browser:\n${event.url}`)
        else if (event.type === "info" || event.type === "progress")
          console.log(event.message)
      },
      prompt: (prompt) =>
        terminal.question(`${prompt.message}\n`, { signal: prompt.signal }),
    },
    { getDeviceId: () => deviceId }
  )
  if (!stored) throw new Error("Login did not complete")
  await saveModelCredential(".env", stored)
  console.log(
    "ChatGPT connected. Credential saved to ignored .env. Redeploy to update the private Worker secret."
  )
} finally {
  terminal.close()
}
