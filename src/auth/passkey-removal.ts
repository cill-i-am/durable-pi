import type { GenericEndpointContext } from "better-auth"
import { APIError } from "better-auth/api"
import { Schema } from "effect"

// Require a later replacement for a passwordless key. Checking the count
// alone would allow two concurrent removals to delete both remaining keys.
// The native endpoint still owns the final ownership check and delete.
export async function guardPasskeyRemoval(
  ctx: GenericEndpointContext,
  userId: string
) {
  const body = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }))(
    ctx.body
  )
  if (body._tag === "None") return
  const adapter = ctx.context.adapter
  const owner = { field: "userId", value: userId }
  const password = await adapter.findOne<{ password?: string | null }>({
    model: "account",
    where: [owner, { field: "providerId", value: "credential" }],
    select: ["password"],
  })
  if (password?.password) return
  const target = await adapter.findOne<{ createdAt: Date | null }>({
    model: "passkey",
    where: [owner, { field: "id", value: body.value.id }],
    select: ["createdAt"],
  })
  if (!target) return
  const newer = await adapter.findOne({
    model: "passkey",
    where: [
      owner,
      { field: "id", operator: "ne", value: body.value.id },
      {
        field: "createdAt",
        operator: "gt",
        value: target.createdAt ?? new Date(0),
      },
    ],
    select: ["id"],
  })
  if (!newer)
    throw new APIError("FORBIDDEN", {
      code: "PASSKEY_REPLACEMENT_REQUIRED",
      message:
        "Add a new passkey before removing this one so you can still sign in.",
    })
}
