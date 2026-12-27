import { createFileRoute } from "@tanstack/react-router"

import { handleAuthRequest } from "../auth/server"
import { getEnv } from "../env"

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handleAuthRequest(request, getEnv()),
      POST: ({ request }) => handleAuthRequest(request, getEnv()),
    },
  },
})
