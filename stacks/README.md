# Infrastructure ownership

`alchemy.run.ts` composes the application and selects local state for development or the existing Cloudflare state service for deployments. Resource declarations live in `resources/`:

| Module | Owns |
| --- | --- |
| `storage.ts` | Authentication D1 database and private R2 buckets |
| `services.ts` | Document extraction and generated-code Workers |
| `terminal.ts` | Native sandbox image, capacity namespace, native Worker and legacy rehearsal Worker |
| `agent.ts` | PersonalAgent Worker, durable namespaces and service bindings |
| `channels.ts` | Email and WhatsApp ingress Workers |
| `website.ts` | Vite website, authentication bindings and canonical URL |
| `worker-settings.ts` | Shared private-worker exposure, observability and production domain selection |

Import environment types from the module that owns the Worker. These are type-only imports; runtime code must not import the deployment entrypoint. Rehearsal stacks import terminal resources directly. The GitHub setup stack remains independently deployable.

Resource IDs are persisted identities. Moving declarations between files does not rename them; changing IDs, introducing namespaces or changing the stack name can replace deployed resources. Keep the existing migration paths, durable class names, container image/namespace separation and state store when reorganizing code.

`pnpm build:workers` bundles entrypoints locally without evaluating infrastructure. The modernization audit compiled the old and new resource graphs with fixture configuration, empty provider layers and in-memory state to compare identities and bindings. That check does not query deployed state or predict provider reconciliation. `alchemy plan` loads the configured remote state service and may need to bootstrap or upgrade it; run it only in the intended authenticated deployment context. Review its replacements, deletions and state-service changes before deploying.

## Production database releases

The main workflow checks the verified SHA again inside the production lock. CI requires the existing Cloudflare state for `durable-pi/production`, the recorded D1 database and the website's live `DB` binding to agree. A missing resource, mismatched account or conflicting identity stops deployment. Investigate with the existing state owner before resuming. Never initialize an empty store to clear this error.

Generate and review additive Drizzle SQL and snapshots locally. Commit them under `migrations/auth` or `migrations/agent`. Keep old versions intact. Only Alchemy applies the D1 history. Yield `AuthDatabase` in each consumer's props so failed migrations block uploads even when the binding ID is unchanged. Agent SQLite migrations run on each object's activation through the checked-in manifest. Run `pnpm db:check:agent` after regenerating it.

Before a schema change, record the current release and verify a recovery point for that database using [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) or a tested private export. Check recovery for affected Durable Objects separately. Memory backups do not cover account data or complete object state. Keep the prior app compatible with the expanded schema.

On failure, stop rollout and inspect the migration journal and deployed revisions. A previous migration may already have succeeded. Prefer a forward fix or revert only incompatible app code through a new verified commit, retaining applied migration files. Never reset a database, edit a receipt or downgrade incompatible Pi storage. A data restore needs separate authorization, paused writes and reconciliation of later changes.
