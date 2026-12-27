import { expect, test } from "@playwright/test"

const password = "Disposable auth fixture password 2026!"

test("auth mode changes focus their heading before the new form", async ({
  page,
}) => {
  await page.goto("/agents")
  await page
    .getByRole("button", {
      name: "First time? Set up your account",
      exact: true,
    })
    .click()
  await expect(
    page.getByRole("heading", { name: "Create your account", exact: true })
  ).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(page.getByLabel("Your name", { exact: true })).toBeFocused()
  await page
    .getByRole("button", { name: "Back to sign in", exact: true })
    .click()
  await expect(
    page.getByRole("heading", { name: "Welcome back", exact: true })
  ).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(
    page.getByRole("button", { name: "Sign in with a passkey", exact: true })
  ).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(page.getByLabel("Email", { exact: true })).toBeFocused()
  await page.goto("/two-factor?returnTo=%2Fagents")
  await page
    .getByRole("button", { name: "Use a recovery code", exact: true })
    .click()
  await expect(
    page.getByRole("heading", { name: "Use a recovery code", exact: true })
  ).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(page.getByLabel("Recovery code", { exact: true })).toBeFocused()
  await page
    .getByRole("button", { name: "Use your authenticator", exact: true })
    .click()
  await expect(
    page.getByRole("heading", { name: "Check your authenticator", exact: true })
  ).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(
    page.getByLabel("Authentication code", { exact: true })
  ).toBeFocused()
})

test("password visibility keeps its value and a full mobile touch target", async ({
  page,
  isMobile,
}) => {
  await page.goto("/agents")
  const field = page.getByLabel("Password", { exact: true })
  await field.fill(password)
  for (const width of isMobile ? [390, 320] : [1280, 800, 768]) {
    await page.setViewportSize({ width, height: 900 })
    const show = page.getByRole("button", {
      name: "Show password",
      exact: true,
    })
    const target = (await show.boundingBox())!
    expect(target.width).toBeGreaterThanOrEqual(isMobile ? 44 : 24)
    expect(target.height).toBeGreaterThanOrEqual(isMobile ? 44 : 24)
    expect(
      await page
        .locator(".auth-entry-panel")
        .evaluate((panel) => panel.scrollWidth <= panel.clientWidth)
    ).toBe(true)
    await show.click()
    await expect(field).toHaveAttribute("type", "text")
    await expect(field).toHaveValue(password)
    const hide = page.getByRole("button", {
      name: "Hide password",
      exact: true,
    })
    await expect(hide).toHaveAttribute("aria-pressed", "true")
    await hide.press("Space")
    await expect(field).toHaveAttribute("type", "password")
    await expect(field).toHaveValue(password)
  }
})

test("owner setup keeps its request locked and returns to sign-in without retaining the setup key", async ({
  page,
}) => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const writes: unknown[] = []
  await page.route("**/api/setup", async (route) => {
    writes.push({
      token: route.request().headers()["x-setup-token"],
      body: route.request().postDataJSON(),
    })
    await held
    await route.fulfill({ json: { status: true } })
  })
  await page.goto("/agents")
  await page
    .getByRole("button", {
      name: "First time? Set up your account",
      exact: true,
    })
    .click()
  await expect(
    page.getByRole("heading", { name: "Create your account", exact: true })
  ).toBeVisible()
  await page.getByLabel("Your name", { exact: true }).fill("Fixture owner")
  await page
    .getByLabel("Setup key", { exact: true })
    .fill("synthetic-setup-key")
  await expect(
    page.getByRole("button", {
      name: "Create account with a passkey",
      exact: true,
    })
  ).toBeEnabled()
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0)
  await page
    .getByRole("button", { name: "Use a password instead", exact: true })
    .click()
  await page.getByLabel("Password", { exact: true }).fill(password)
  await page
    .getByRole("button", { name: "Create owner account", exact: true })
    .click()
  await expect.poll(() => writes.length).toBe(1)
  await expect(page.getByLabel("Setup key", { exact: true })).toBeDisabled()
  await expect(
    page.getByRole("button", { name: "Use a passkey instead", exact: true })
  ).toBeDisabled()
  await expect(
    page.getByRole("button", { name: "Back to sign in", exact: true })
  ).toBeDisabled()
  release()
  await expect(
    page.getByRole("heading", { name: "Welcome back", exact: true })
  ).toBeVisible()
  await expect(page.getByLabel("Setup key", { exact: true })).toHaveCount(0)
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
  expect(writes).toEqual([
    { token: "synthetic-setup-key", body: { name: "Fixture owner", password } },
  ])
})

test("password recovery retries an unavailable request and shows the non-enumerating receipt", async ({
  page,
}) => {
  let writes = 0
  await page.route("**/api/auth/request-password-reset", (route) => {
    writes++
    expect(route.request().postDataJSON()).toEqual({
      email: "recovery@example.invalid",
    })
    return writes === 1
      ? route.fulfill({ status: 503, json: { message: "Synthetic failure" } })
      : route.fulfill({ json: { status: true } })
  })
  await page.goto("/forgot-password?returnTo=%2Fagents%2Fhome")
  await page
    .getByLabel("Email", { exact: true })
    .fill("recovery@example.invalid")
  await page
    .getByRole("button", { name: "Send reset link", exact: true })
    .click()
  await expect(page.getByRole("alert")).toContainText(
    "Could not request a reset"
  )
  await page
    .getByRole("button", { name: "Send reset link", exact: true })
    .click()
  await expect(
    page.getByRole("heading", { name: "Check your inbox", exact: true })
  ).toBeVisible()
  await expect(
    page.getByText("If this email belongs to your Pi account", { exact: false })
  ).toBeVisible()
  await expect(
    page.getByRole("link", { name: "Back to sign in", exact: true })
  ).toHaveAttribute("href", "/agents/home")
  await page
    .getByRole("button", { name: "Try another email", exact: true })
    .click()
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue("")
  expect(writes).toBe(2)
})

test("password reset validates confirmation, removes the token and provides recovery for missing links", async ({
  page,
}) => {
  let writes = 0
  await page.route("**/api/auth/reset-password", (route) => {
    writes++
    expect(route.request().postDataJSON()).toEqual({
      newPassword: password,
      token: "synthetic_reset_token_2026",
    })
    return route.fulfill({ json: { status: true } })
  })
  await page.goto("/reset-password#token=synthetic_reset_token_2026")
  await page.getByLabel("New password", { exact: true }).fill(password)
  await page
    .getByLabel("Confirm password", { exact: true })
    .fill("Different fixture password 2026!")
  await page
    .getByRole("button", { name: "Reset password", exact: true })
    .click()
  await expect(page.getByRole("alert")).toContainText("match")
  expect(writes).toBe(0)
  await page.getByLabel("Confirm password", { exact: true }).fill(password)
  await page
    .getByRole("button", { name: "Reset password", exact: true })
    .click()
  await expect(
    page.getByRole("heading", { name: "Your password is reset", exact: true })
  ).toBeVisible()
  await expect(page).toHaveURL(/\/reset-password$/)
  expect(writes).toBe(1)
  await page.goto("/reset-password")
  await expect(
    page.getByRole("heading", {
      name: "This link isn’t available",
      exact: true,
    })
  ).toBeVisible()
  await expect(
    page.getByRole("link", { name: "Request a new link", exact: true })
  ).toHaveAttribute("href", "/forgot-password")
})

test("two-factor recovery clears mode drafts and returns to the authenticator after a rejected code", async ({
  page,
}) => {
  let writes = 0
  await page.route("**/api/auth/two-factor/verify-backup-code", (route) => {
    writes++
    expect(route.request().postDataJSON()).toEqual({
      code: "synthetic-recovery-code",
      trustDevice: false,
    })
    return route.fulfill({
      status: 400,
      json: { code: "INVALID_BACKUP_CODE", message: "Invalid recovery code" },
    })
  })
  await page.goto("/two-factor?returnTo=%2Fagents")
  await page.getByLabel("Authentication code", { exact: true }).fill("123456")
  await page
    .getByRole("button", { name: "Use a recovery code", exact: true })
    .click()
  await expect(page.getByLabel("Recovery code", { exact: true })).toHaveValue(
    ""
  )
  await page
    .getByLabel("Recovery code", { exact: true })
    .fill("synthetic-recovery-code")
  await page
    .getByRole("button", { name: "Use code and sign in", exact: true })
    .click()
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Use code and sign in", exact: true })
  ).toBeEnabled()
  await page
    .getByRole("button", { name: "Use your authenticator", exact: true })
    .click()
  await expect(
    page.getByLabel("Authentication code", { exact: true })
  ).toHaveValue("")
  expect(writes).toBe(1)
})

test("unsupported passkeys leave password sign-in available", async ({
  page,
  isMobile,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "PublicKeyCredential", { value: undefined })
  })
  await page.goto("/agents")
  await expect(
    page.getByRole("button", { name: "Sign in with a passkey", exact: true })
  ).toBeDisabled()
  await expect(
    page.getByText(
      "Passkeys aren’t supported here. Use your password to sign in.",
      { exact: true }
    )
  ).toBeVisible()
  await page
    .getByRole("button", {
      name: "First time? Set up your account",
      exact: true,
    })
    .click()
  await expect(page.getByLabel("Password", { exact: true })).toBeEnabled()
  await expect(
    page.getByRole("button", { name: "Create owner account", exact: true })
  ).toBeEnabled()
  await expect(
    page.getByRole("button", {
      name: "Create account with a passkey",
      exact: true,
    })
  ).toHaveCount(0)
  await page
    .getByRole("button", { name: "Back to sign in", exact: true })
    .click()
  await page
    .getByLabel("Email", { exact: true })
    .fill("browser-smoke@example.invalid")
  await page
    .getByLabel("Password", { exact: true })
    .fill("Disposable browser fixture password 2026!")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(
    page.getByRole("region", { name: "Assistants", exact: true })
  ).toBeVisible()
  await page.getByRole("button", { name: "Edit Navi", exact: true }).click()
  await expect(
    page.getByRole("heading", { name: "Edit assistant", exact: true })
  ).toBeVisible()
  await expect(page.locator(".assistant-editor-sheet")).toHaveAttribute(
    "role",
    isMobile ? "dialog" : "region"
  )
  await expect(page.locator(".assistant-collection")).toBeAttached()
  await expect(page.locator(".chat-workspace")).toHaveCount(0)
  await page
    .getByRole("button", {
      name: isMobile ? "Close sheet" : "Cancel",
      exact: true,
    })
    .click()
  await expect(page).toHaveURL(/\/agents$/)
})

test("two-factor detail focuses its heading and returns to its security opener", async ({
  page,
  isMobile,
}) => {
  const writes: unknown[] = []
  await page.route("**/api/auth/get-session**", async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    await route.fulfill({
      response,
      json: data?.user
        ? { ...data, user: { ...data.user, twoFactorEnabled: true } }
        : data,
    })
  })
  await page.route("**/api/auth/two-factor/**", async (route) => {
    writes.push(route.request().postDataJSON())
    await route.fulfill({
      status: 400,
      json: { message: "No changes in this read-only fixture" },
    })
  })
  await page.goto("/settings/security")
  await page
    .getByLabel("Email", { exact: true })
    .fill("browser-smoke@example.invalid")
  await page
    .getByLabel("Password", { exact: true })
    .fill("Disposable browser fixture password 2026!")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  for (const width of isMobile ? [390, 320] : [1280, 800, 768]) {
    await page.setViewportSize({ width, height: 900 })
    const manage = page.getByRole("button", { name: "Manage", exact: true })
    await manage.click()
    await expect(
      page.getByRole("heading", {
        name: "Manage two-factor authentication",
        exact: true,
      })
    ).toBeFocused()
    await page
      .getByRole("button", { name: "Generate new recovery codes", exact: true })
      .click()
    await expect(
      page.getByRole("heading", {
        name: "Replace your recovery codes?",
        exact: true,
      })
    ).toBeFocused()
    const currentPassword = page.getByLabel("Current password", { exact: true })
    await expect(currentPassword).toHaveValue("")
    await currentPassword.fill("Synthetic current password")
    await expect(currentPassword).toBeFocused()
    await page
      .getByRole("button", { name: "Back to account security", exact: true })
      .click()
    await expect(manage).toBeFocused()
  }
  expect(writes).toEqual([])
})

test("model sign-in restoration errors keep readable width and contextual status", async ({
  page,
  isMobile,
}) => {
  await page.route("**/api/agent/model-account**", (route) =>
    route.fulfill({
      status: 503,
      json: { error: "Synthetic restoration failure" },
    })
  )
  await page.goto("/family/model-access")
  await page
    .getByLabel("Email", { exact: true })
    .fill("browser-smoke@example.invalid")
  await page
    .getByLabel("Password", { exact: true })
    .fill("Disposable browser fixture password 2026!")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  const failure = page
    .getByRole("alert")
    .filter({ hasText: "Could not restore the previous sign-in" })
  await expect(failure).toBeVisible()
  for (const width of isMobile ? [390, 320] : [1280, 800, 768]) {
    await page.setViewportSize({ width, height: 900 })
    const dimensions = await failure.evaluate((el) => ({
      width: el.getBoundingClientRect().width,
      available: el.parentElement!.clientWidth,
      height: el.getBoundingClientRect().height,
    }))
    expect(
      Math.abs(dimensions.width - dimensions.available)
    ).toBeLessThanOrEqual(1)
    expect(dimensions.height).toBeLessThan(200)
    await expect(
      page.getByRole("button", { name: "Sign in with ChatGPT", exact: true })
    ).toBeInViewport()
    await expect(
      page.getByText(
        "Sign in to ChatGPT, then paste the final return address here to finish.",
        { exact: true }
      )
    ).toHaveCount(0)
  }
})
