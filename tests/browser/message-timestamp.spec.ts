import { expect, test } from "@playwright/test"
import { build } from "esbuild"

test("timestamps follow edits, fallback labels and device time zone changes", async ({
  page,
}) => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
        import {createRoot} from "react-dom/client"
        import {flushSync} from "react-dom"
        import {MessageTimestamp} from "./src/features/conversation/message-timestamp"
        const root=createRoot(document.getElementById("root"))
        window.addEventListener("render-time", ({detail}) =>
          flushSync(() => root.render(<MessageTimestamp {...detail} />)))
      `,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
  })
  await page.setContent('<div id="root"></div>')
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text })
  const session = await page.context().newCDPSession(page)
  const instant = "2026-03-29T00:59:00Z"
  for (const timezoneId of [
    "Europe/Dublin",
    "America/New_York",
    "Asia/Kathmandu",
  ]) {
    await session.send("Emulation.setTimezoneOverride", { timezoneId })
    for (const props of [
      { at: instant },
      { startedAt: instant },
      { at: "2026-03-29T01:01:00Z" },
      { at: instant },
    ]) {
      const expected = await page.evaluate((detail) => {
        window.dispatchEvent(new CustomEvent("render-time", { detail }))
        const date = new Date(detail.at ?? detail.startedAt!)
        const prefix = detail.at ? "" : "Started "
        return {
          iso: date.toISOString(),
          title: prefix + date.toLocaleString(),
          text:
            prefix +
            date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        }
      }, props)
      const time = page.locator("time")
      await expect(time).toHaveAttribute("datetime", expected.iso)
      await expect(time).toHaveAttribute("title", expected.title)
      await expect(time).toHaveText(expected.text)
    }
  }
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent("render-time", { detail: { at: "invalid" } })
    )
  )
  await expect(page.locator("#root")).toHaveText("Time unavailable")
})
