import type { Page } from "@playwright/test";

export type Call = { cmd: string; args: Record<string, unknown> };

/**
 * Makes the page believe it runs inside Stint's desktop shell. Settings go to a
 * fake SQLite (kept in localStorage, so they survive a reload) and every other
 * command is only recorded, so a test can read what the page asked Rust to do.
 */
export async function mockTauri(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const calls: Call[] = [];
    let callbacks = 0;
    w.isTauri = true;
    w.__calls = calls;
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => ++callbacks,
      unregisterCallback: () => {},
      convertFileSrc: (p: string) => p,
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        calls.push({ cmd, args });
        if (cmd === "plugin:sql|load") return args.db;
        if (cmd === "plugin:sql|select") {
          const query = String(args.query);
          if (query.includes("FROM settings")) {
            const saved = localStorage.getItem("mock-settings");
            return saved ? [{ value: saved }] : [];
          }
          return [];
        }
        if (cmd === "plugin:sql|execute") {
          if (String(args.query).includes("INTO settings")) localStorage.setItem("mock-settings", (args.values as string[])[0]);
          return [1, 0];
        }
        return null;
      },
    };
  });
}

/** The commands the page has sent to the shell so far, oldest first. */
export function calls(page: Page, cmd: string): Promise<Record<string, unknown>[]> {
  return page.evaluate((c) => (window as unknown as { __calls: Call[] }).__calls.filter((x) => x.cmd === c).map((x) => x.args), cmd);
}
