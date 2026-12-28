import { randomUUID } from "node:crypto"
import { open, readFile, rename, unlink } from "node:fs/promises"

export async function readOptionalFile(path: string) {
  try {
    return await readFile(path, "utf8")
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT")
      return undefined
    throw cause
  }
}

export async function saveModelCredential(path: string, credential: object) {
  const env = ((await readOptionalFile(path)) ?? "")
    .split("\n")
    .filter((line) => !line.startsWith("OPENAI_CREDENTIAL="))
    .join("\n")
    .trimEnd()
  const temporary = `${path}.${randomUUID()}.tmp`
  const file = await open(temporary, "wx", 0o600)
  try {
    try {
      await file.writeFile(
        `${env}\nOPENAI_CREDENTIAL='${JSON.stringify(credential)}'\n`
      )
    } finally {
      await file.close()
    }
    await rename(temporary, path)
  } catch (cause) {
    await unlink(temporary)
    throw cause
  }
}
