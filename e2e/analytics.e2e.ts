import { expect, test } from "@playwright/test";

const HOUR = 3_600_000;
const DESIGN = 1;
const STUDY = 2;

/** A focus session on a day of December 2026. */
const session = (id: number, intention: string, categoryId: number, day: number, hour: number, hours: number) => {
  const startedAt = new Date(2026, 11, day, hour).getTime();
  const focusedMs = hours * HOUR;
  return { id, kind: "focus", intention, categoryId, startedAt, endedAt: startedAt + focusedMs, plannedMs: focusedMs, focusedMs, reflection: "", rating: 0 };
};

const data = {
  categories: [
    { id: DESIGN, name: "Design", color: "#4f8ee8" },
    { id: STUDY, name: "Study", color: "#52b788" },
  ],
  sessions: [
    session(7, "Sketches", DESIGN, 2, 9, 2),
    session(8, "Icons", DESIGN, 2, 10, 2),
    session(6, "Sketches", DESIGN, 9, 9, 1),
    session(5, "Go course", STUDY, 16, 9, 2),
    session(1, "Sketches", DESIGN, 21, 8, 10),
    session(2, "Go course", STUDY, 21, 19, 1),
    session(3, "Sketches", DESIGN, 22, 9, 1),
    session(4, "Go course", STUDY, 26, 10, 1),
  ],
  settings: {},
};

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 27, 12));
  await page.addInitScript((saved) => localStorage.setItem("stint-data", JSON.stringify(saved)), data);
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Analytics" }).click();
});

test("a picked task lights its beads, and a filter keeps the days and the chips", async ({ page }) => {
  await page.getByRole("button", { name: "Week", exact: true }).click();
  const board = page.getByRole("region", { name: "When you focused" });
  const days = board.getByTitle(/^Open /);
  const chips = page.getByRole("group", { name: "Filter by category" }).getByRole("button");
  await expect(days).toHaveCount(6);

  await page.getByRole("region", { name: "Where the time went" }).getByRole("button", { name: /^Sketches/ }).click();
  await expect(board.getByRole("button", { name: /^Sketches/, pressed: true })).toHaveCount(2);
  await expect(board.getByRole("button", { name: /^Sketches/ }).locator(".dim")).toHaveCount(0);
  await expect(board.getByRole("button", { name: /^Go course/ }).filter({ has: page.locator(".dim") })).toHaveCount(2);

  await chips.filter({ hasText: "Design" }).click();
  await expect(board.getByRole("button", { name: /^Go course/ })).toHaveCount(0);
  // Saturday only had the other category.
  await expect(days).toHaveCount(6);

  // Tuesday only has this one.
  await board.getByTitle("Open Tuesday 22").click();
  await expect(page.getByRole("heading", { name: "Tuesday 22 December" })).toBeVisible();
  await expect(chips).toHaveText(["All", /^Design/]);
});

test("two tasks at the same time share the line, and each half of it picks one", async ({ page }) => {
  await page.getByRole("button", { name: "Week", exact: true }).click();
  // Back to the week of 2 December.
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Previous period" }).click();
  const board = page.locator(".board");
  const first = (await board.getByRole("button", { name: /^Sketches/ }).boundingBox())!;
  const second = (await board.getByRole("button", { name: /^Icons/ }).boundingBox())!;
  expect([second.y, second.height]).toEqual([first.y, first.height]);

  const between = (second.x + first.x + first.width) / 2;
  const pressed = board.getByRole("button", { pressed: true });
  await page.mouse.click(between, first.y + first.height * 0.25);
  await expect(pressed).toHaveAccessibleName(/^Sketches/);
  await page.mouse.click(between, first.y + first.height * 0.75);
  await expect(pressed).toHaveAccessibleName(/^Icons/);
});

test("a session picked in the day opens in its dialog", async ({ page }) => {
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await page.getByTitle("Open Tuesday 22").click();
  await page.getByRole("region", { name: "Your day" }).getByRole("button", { name: /^Sketches/ }).click();
  await page.getByRole("button", { name: "Edit session" }).click();
  await expect(page.getByRole("dialog").getByRole("textbox").first()).toHaveValue("Sketches");
});

test("a day without the filtered category says so, with no change", async ({ page }) => {
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await page.getByTitle("Open Monday 21").click();
  await page.getByRole("button", { name: /^Study/ }).click();
  const change = page.locator(".sum-total .muted");
  await expect(change).toHaveText("−50% ↓ from 2h, an average day the week before");

  // Tuesday only has the other category.
  await page.getByRole("button", { name: "Next period" }).click();
  await expect(change).toHaveText("2h was an average day the week before");
  await expect(page.getByText("No Study sessions on this day.")).toBeVisible();
});

test("a week without the filtered category is down 100%", async ({ page }) => {
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await page.getByRole("button", { name: /^Design/ }).click();
  await page.getByRole("button", { name: "Previous period" }).click();
  await expect(page.locator(".sum-total .muted")).toHaveText("−100% ↓ from 1h the week before");
});

test("under a filter, time in two sessions at once is explained in every view", async ({ page }) => {
  const total = page.locator(".sum-total strong").first();
  const note = page.getByText("1h of Design ran at the same time as other Design work, so the days above count it once.");
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await page.getByRole("button", { name: /^Design/ }).click();
  await expect(note).toBeVisible();

  await page.getByRole("button", { name: "Wednesday 2 December, 3h" }).click();
  await page.getByRole("button", { name: "Open the day" }).click();
  await expect(total).toHaveText("4h");
  await expect(note).toBeVisible();

  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(total).toHaveText("4h");
  await expect(note).toBeVisible();
});

test("the month keeps its scale under a filter", async ({ page }) => {
  await page.getByRole("button", { name: "Month", exact: true }).click();
  const board = page.locator(".month-board");
  // Monday's 10 hours, the gap and the other category's hour.
  await expect(board).toHaveCSS("--slots", "12");
  await page.getByRole("button", { name: /^Study/ }).click();
  await expect(board.getByRole("button", { name: "Monday 21 December, 1h" })).toBeVisible();
  await expect(board).toHaveCSS("--slots", "12");
});

test("the beads stay the same size in a window bigger than the one Stint is drawn for", async ({ page }) => {
  // The first on the screen, a whole one in every view.
  const bead = async () => (await page.locator(".bead").first().boundingBox())!.width;
  for (const view of ["Week", "Month", "Day"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: view, exact: true }).click();
    // Today is a Sunday without sessions, and Saturday has one.
    if (view === "Day") await page.getByRole("button", { name: "Previous period" }).click();
    const drawn = await bead();
    await page.setViewportSize({ width: 1920, height: 1080 });
    expect.soft(await bead(), view).toBeCloseTo(drawn, 0);
  }
});
