import { expect, test, type Page } from "@playwright/test";

const HOUR = 3_600_000;
const DESIGN = 1;
const STUDY = 2;

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

/** A focus session on a day of December 2026. */
const session = (id: number, intention: string, categoryId: number, day: number, hour: number, hours: number) => {
  const startedAt = at(day, hour);
  const focusedMs = hours * HOUR;
  return { id, kind: "focus", intention, categoryId, startedAt, endedAt: startedAt + focusedMs, plannedMs: focusedMs, focusedMs, reflection: "", rating: 0 };
};

const data = {
  categories: [
    { id: DESIGN, name: "Design", color: "#4f8ee8" },
    { id: STUDY, name: "Study", color: "#52b788" },
  ],
  sessions: [
    // The week before, an hour on both.
    session(1, "Sketches", DESIGN, 15, 9, 1),
    session(2, "Go course", STUDY, 15, 9, 1),
    // From 9 to 13: Design on two tasks from 10 to 11, and Study beside it from 11 to 12.
    session(3, "Sketches", DESIGN, 22, 9, 2),
    session(4, "Icons", DESIGN, 22, 10, 2),
    session(5, "Go course", STUDY, 22, 11, 2),
  ],
  settings: {},
};

const open = (page: Page, tab: string) => page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: tab }).click();

const flip = async (page: Page) => {
  await open(page, "Settings");
  await page.getByRole("button", { name: /^Categories/ }).click();
  await page.getByText("Count categories separately").click();
};

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(at(27, 12));
  // Only on the first load, so a reload has what the test changed.
  await page.addInitScript((saved) => {
    if (!localStorage.getItem("stint-data")) localStorage.setItem("stint-data", JSON.stringify(saved));
  }, data);
  await page.goto("/");
});

test("the switch counts each category in full, stays on, and off brings the numbers back", async ({ page }) => {
  const shows = async (x: { total: string; word: string; before: string; design: string; shares: string; note: string; course: string }) => {
    await open(page, "Timer");
    // Tuesday's small bar.
    const tuesday = page.locator(".week-bar").nth(1);
    await expect(tuesday).toHaveAccessibleName(`Tue 22 Dec: ${x.total}`);
    await tuesday.click();
    await expect(page.locator(".ribbon-sum")).toHaveText(`${x.total} ${x.word}`);
    await open(page, "Analytics");
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect(page.locator(".sum-total")).toHaveText(`${x.total} ${x.word} ${x.before} the whole week before`);
    await expect(page.getByRole("group", { name: "Filter by category" }).getByRole("button")).toHaveText(["All", `Design${x.design}`, "Study2h"]);
    await expect(page.getByTitle("Open Tuesday 22")).toHaveText(`Tuesday 22 ${x.total}`);
    await expect(page.locator(".board-foot")).toContainText(`Week average${x.total}${x.before} the week before.`);
    const went = page.getByRole("region", { name: "Where the time went" });
    await expect(went.getByRole("img")).toHaveAccessibleName(x.shares);
    await expect(went.locator(".went-twice")).toHaveText(x.note);
    const course = went.getByRole("button", { name: /Go course/ });
    await course.click();
    await expect(page.locator(".board-foot")).toContainText(x.course);
    await course.click();
  };
  const off = {
    total: "4h",
    word: "focused",
    before: "1h",
    design: "4h",
    shares: "Design 67%, Study 33%",
    note: "2h ran at the same time as something else, so the week counts it once.",
    course: "2h over 1 day, 1 session, 50% of the focus",
  };
  const on = {
    total: "5h",
    word: "in total",
    before: "2h",
    design: "3h",
    shares: "Design 60%, Study 40%",
    note: "1h ran at the same time as something else in the same category, so the week counts it once.",
    course: "2h over 1 day, 1 session, 40% of the total",
  };

  await shows(off);
  await flip(page);
  await shows(on);
  await page.reload();
  await shows(on);
  await flip(page);
  await shows(off);
});

test("the switch on the Analytics page is the one in Settings, and leaves the timer's dial as it was set", async ({ page }) => {
  const dial = page.getByRole("slider");
  await expect(dial).toHaveAttribute("aria-valuenow", "25");
  await dial.press("ArrowRight");
  await expect(dial).toHaveAttribute("aria-valuenow", "26");

  await open(page, "Analytics");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  const total = page.locator(".sum-total");
  const filters = page.getByRole("group", { name: "Filter by category" });
  const apart = filters.getByRole("switch", { name: "Count categories separately", exact: true });
  await expect(total).toContainText("4h focused");
  await expect(apart).not.toBeChecked();
  await apart.click();
  await expect(apart).toBeChecked();
  await expect(total).toContainText("5h in total");
  await filters.getByRole("button", { name: /^Design/ }).click();
  await expect(total).toContainText("3h focused");
  await expect(apart).toBeVisible();

  await open(page, "Timer");
  await expect(dial).toHaveAttribute("aria-valuenow", "26");
  await open(page, "Settings");
  await page.getByRole("button", { name: /^Categories/ }).click();
  await expect(page.getByRole("switch", { name: "Count categories separately" })).toBeChecked();
  await page.reload();
  await open(page, "Analytics");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Count categories separately" })).toBeChecked();
});

test("the month, the day and what is copied from it count each category in full", async ({ page }) => {
  await flip(page);
  await open(page, "Analytics");
  await page.getByRole("button", { name: "Month", exact: true }).click();
  const tuesday = page.getByRole("button", { name: /^Tuesday 22 December/ });
  await expect(tuesday).toHaveAccessibleName("Tuesday 22 December, 5h");
  await tuesday.click();
  await expect(tuesday.locator(".board-tip")).toHaveText("Tuesday 22 DecemberBest day, Design 3h, Study 2h");
  await expect(page.locator(".board-foot")).toContainText("5h in total: Design 3h and Study 2h. 3 sessions.");

  await page.getByRole("button", { name: "Open the day" }).click();
  const total = page.locator(".sum-total strong");
  await expect(total).toHaveText("5h");
  await expect(page.locator(".sum-total .muted")).toHaveText("+150% ↑ from 2h, an average day the week before");

  // Kept on the page, so the test leaves the computer's clipboard alone.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => void (document.body.dataset.copied = text);
  });
  const body = page.locator("body");
  await page.getByRole("button", { name: "Copy a summary of this day" }).click();
  await expect(body).toHaveAttribute("data-copied", /Total of 5h in 3 sessions[^]*Design: 3h\nStudy: 2h/);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save this day as a CSV" }).click();
  let csv = "";
  for await (const chunk of await (await download).createReadStream()) csv += chunk;
  expect(csv).toContain("All categories,,,5:00,");
  await page.getByRole("button", { name: "Copy the time per task" }).click();
  await expect(body).toHaveAttribute("data-copied", /All categories: 5h$/);

  await page.getByRole("button", { name: /^Design/ }).first().click();
  // One category's time is all focus.
  await expect(page.locator(".sum-total")).toContainText("3h focused");
  await expect(page.getByText("1h of Design ran at the same time as other Design work")).toBeVisible();
});

/** At noon, a session from `start` that went from Design to Study at 11:00, after `hours` of focus, beside a side task on Design from `side`. */
const running = async (page: Page, start: number, hours: number, side: number) => {
  const live = {
    timer: { status: "running", kind: "focus", startedAt: start, endsAt: at(27, 13), plannedMs: at(27, 13) - start, pausedMs: 0 },
    intention: "Go course",
    categoryId: STUDY,
    done: [{ intention: "Sketches", categoryId: DESIGN, endedAt: at(27, 11), focusedMs: hours * HOUR }],
    side: {
      timer: { status: "running", kind: "focus", startedAt: side, endsAt: side, plannedMs: 0, pausedMs: 0, flow: true },
      intention: "Icons",
      categoryId: DESIGN,
    },
  };
  await page.evaluate((saved) => localStorage.setItem("stint-live", JSON.stringify(saved)), live);
  await page.reload();
};

test("the Timer page counts a running session by the category of each of its tasks", async ({ page }) => {
  await running(page, at(26, 23), 12, at(27, 10, 30));
  const total = page.locator(".ribbon-total");
  await expect(total).toHaveText("13h");
  await flip(page);
  await open(page, "Timer");
  // Design from 23:00 to noon, and Study's hour.
  await expect(total).toHaveText("14h");
});

test("with categories together, the Timer page counts a running session from its start, moved after a switch too", async ({ page }) => {
  // The start was 10:00 at the switch, and then moved to 9:00.
  await running(page, at(27, 9), 1, at(27, 11));
  await expect(page.locator(".ribbon-total")).toHaveText("3h");
});
