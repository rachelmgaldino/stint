import { expect, test } from "@playwright/test";
import { calls, mockTauri } from "./tauri-mock";

test.beforeEach(async ({ page }) => {
  await mockTauri(page);
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: /^Look/ }).click();
});

test("the floating timer's settings show in the desktop app", async ({ page }) => {
  await expect(page.getByRole("switch", { name: /Show a floating timer/ })).toBeChecked();
  await expect(page.getByRole("switch", { name: /Keep it on top of other apps/ })).toBeChecked();
});

test("the floating timer is hidden from screenshots by default, and flipping it tells the shell and is saved", async ({ page }) => {
  const hide = page.getByRole("switch", { name: /Hide it from screenshots and screen sharing/ });
  await expect(hide).toBeChecked();
  await expect.poll(async () => (await calls(page, "float_config")).at(-1)?.contentProtected).toBe(true);
  await page.getByText("Hide it from screenshots and screen sharing").click();
  await expect.poll(async () => (await calls(page, "float_config")).at(-1)?.contentProtected).toBe(false);
  await page.reload();
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: /^Look/ }).click();
  await expect(hide).not.toBeChecked();
  await page.getByText("Hide it from screenshots and screen sharing").click();
  await expect.poll(async () => (await calls(page, "float_config")).at(-1)?.contentProtected).toBe(true);
});

test("the label is in Portuguese when the language is", async ({ page }) => {
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("mock-settings") ?? "{}");
    localStorage.setItem("mock-settings", JSON.stringify({ ...s, language: "pt-BR" }));
  });
  await page.reload();
  await page.getByRole("navigation", { name: "Principal" }).getByRole("button", { name: "Ajustes" }).click();
  await page.getByRole("button", { name: /^Visual/ }).click();
  await expect(page.getByRole("switch", { name: /Esconder de capturas de tela e de compartilhamento de tela/ })).toBeChecked();
});

test("flipping keep on top tells the shell and is saved", async ({ page }) => {
  await page.getByText("Keep it on top of other apps").click();
  await expect.poll(async () => (await calls(page, "float_config")).at(-1)?.onTop).toBe(false);
  await page.reload();
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: /^Look/ }).click();
  await expect(page.getByRole("switch", { name: /Keep it on top of other apps/ })).not.toBeChecked();
});
