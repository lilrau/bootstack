import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { app, distro, expect, openTab, palette, stack, summary, test, view } from "./fixtures";

const CLI = "packages/cli/dist/bootstack.mjs";

test("from nothing to a copied script without touching the mouse", async ({ page, context }, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/dashboard");
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();

  const dialog = await palette(page);
  // Adding keeps the palette open, so several apps go in one after the other.
  await page.keyboard.type("dock");
  await expect(dialog.getByRole("option", { selected: true })).toContainText("Docker Engine");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("option", { selected: true }).getByLabel("Chosen")).toBeVisible();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("terminal");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+a");
  await page.keyboard.type("switch to fedora");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(distro(page)).toHaveAccessibleName(/Fedora/);
  await expect(page.getByLabel("Setup name")).toHaveValue("My setup");
  await expect(stack(page, "Terminal")).toHaveAttribute("aria-pressed", "true");
  await expect(app(page, "docker")).toBeChecked();

  // The right arrow opens the sources of an app.
  await palette(page);
  await page.keyboard.type("vlc");
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("combobox")).toHaveAttribute("placeholder", "Choose a source");
  await page.keyboard.type("flat");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(view(page)).toContainText("org.videolan.VLC");

  await palette(page);
  await page.keyboard.type("copy the script");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Script copied")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());

  await page.keyboard.press("3");
  const file = info.outputPath("setup.json");
  await expect(page.getByRole("tab", { name: "JSON" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Copy", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  writeFileSync(file, await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied).toBe(execFileSync("node", [CLI, "generate", file], { encoding: "utf8" }));
});

test("the catalog is a list you walk with single keys", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();
  await page.keyboard.press("j");
  await expect(app(page, "firefox")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(app(page, "firefox")).toBeChecked();
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  await expect(app(page, "firefox")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Where Firefox comes from" })).toBeVisible();
  await page.keyboard.press("]");
  await expect(app(page, "git")).toBeFocused();

  await page.keyboard.press("u");
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();
  await page.keyboard.press("Shift+U");
  await expect(summary(page)).toHaveText(/^1 app/);

  await page.keyboard.press("2");
  await expect(page.getByTestId("file")).toContainText("bootstack");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  // Typing in a field never triggers a shortcut.
  await page.keyboard.press("/");
  await page.keyboard.type("jcdu");
  await expect(page.getByLabel("Search apps")).toHaveValue("jcdu");
});

test("tabs, the palette's empty state and closing it behave as expected", async ({ page }) => {
  await page.goto("/dashboard");
  await (await openTab(page, "Script")).waitFor();
  await page.getByRole("tab", { name: "Script" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "JSON" })).toBeFocused();

  const dialog = await palette(page);
  await expect(dialog.getByRole("option", { name: /Copy script/ })).toHaveCount(0);
  await page.keyboard.type("zzzz qqqq");
  await expect(dialog.getByText('Nothing matches "zzzz qqqq"')).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(dialog).toBeHidden();

  await palette(page);
  await page.keyboard.type("some-package");
  await page.keyboard.press("Enter");
  await expect(summary(page)).toHaveText(/^1 package/);
});

test("the first Tab offers to skip to the catalog", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Search apps")).toBeFocused();
});

test("a dialog that is still closing does not take the focus from the next one", async ({ page }) => {
  await page.goto("/dashboard");
  await stack(page, "Minimal").click();
  await page.keyboard.press("s");
  const share = page.getByRole("dialog", { name: "Share this setup" });
  await expect(share).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox");
  await page.keyboard.type("rip");
  await expect(share).toHaveCount(0);
  await page.keyboard.type("grep");
  await expect(search).toHaveValue("ripgrep");
});

test("a menu that has just closed does not take the focus from the dialog that follows", async ({ page }) => {
  await page.goto("/dashboard");
  await distro(page).click();
  // The key arrives as the menu leaves the page, right before the menu gives the focus back.
  await page.evaluate(() => {
    const menu = document.querySelector("[role=menu]");
    const observer = new MutationObserver(() => {
      if (menu?.isConnected) return;
      observer.disconnect();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "i", bubbles: true, cancelable: true }));
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole("menuitemradio", { name: /^Fedora/ }).click();
  const list = page.getByRole("dialog", { name: "Import or compare" }).getByRole("textbox");
  await expect(list).toBeVisible();
  // That the focus does not move can only be seen by waiting.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
  await expect(list).toBeFocused();
  await page.keyboard.insertText("ripgrep 15.1-1");
  await expect(list).toHaveValue("ripgrep 15.1-1");
});

test("a menu that is closed goes back to its button", async ({ page }) => {
  await page.goto("/dashboard");
  await distro(page).click();
  await expect(page.getByRole("menu")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(distro(page)).toBeFocused();
});

test("the row in use is never under a bar that stays in place", async ({ page }) => {
  await page.goto("/dashboard");
  const covered = () =>
    page.evaluate(() => {
      const row = document.activeElement?.closest("li");
      if (!row) return "no row";
      const { left, top, width, height } = row.getBoundingClientRect();
      const middle = document.elementFromPoint(left + width / 3, top + height / 2);
      return row.contains(middle) ? "" : `${document.activeElement?.id ?? ""} at ${Math.round(top)}`;
    });
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 683, height: 325 }]) {
    await page.setViewportSize(size);
    await page.keyboard.press("j");
    for (const key of ["j", "k"]) {
      const hidden: string[] = [];
      for (let press = 0; press < 30; press++) {
        await page.keyboard.press(key);
        const row = await covered();
        if (row) hidden.push(row);
      }
      expect(hidden, `${key} at ${size.width}x${size.height}`).toEqual([]);
    }
  }
});

test("holding j down on a slow machine neither fails nor loses a press", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/dashboard");
  await expect(page.locator("label:has(#pick-firefox)")).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await Promise.all(Array.from({ length: 100 }, () => page.keyboard.press("j")));
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const position = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("main li input[type=checkbox][id^=pick-]")];
    return rows.indexOf(document.activeElement as Element) + 1;
  });
  expect(position).toBe(100);
  expect(errors).toEqual([]);
});
