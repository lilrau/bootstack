import { app, distro, expect, openTab, palette, pick, stack, summary, switchDistro, test, toast } from "./fixtures";

/** What nobody should lose: a setup somebody worked on, and their place on the page. */

test("looking at a link leaves the own setup alone until something changes", async ({ page, context }) => {
  await page.goto("/dashboard");
  await stack(page, "Gaming").click();
  await page.getByRole("textbox", { name: "Setup name" }).fill("My laptop");
  const mine = await summary(page).innerText();

  const visit = await context.newPage();
  await visit.goto("/dashboard#stacks=minimal&distro=alpine");
  await expect(toast(visit)).toContainText('"My laptop" stays saved until you change this one');
  await expect(distro(visit)).toHaveAccessibleName(/Alpine/);
  // A reload is still the same visit.
  await visit.reload();
  await expect(distro(visit)).toHaveAccessibleName(/Alpine/);
  await visit.close();

  const later = await context.newPage();
  await later.goto("/dashboard");
  await expect(summary(later)).toHaveText(mine);

  // Changing the visited one makes it the own one, and undo still knows the way back after a reload.
  await later.goto("/dashboard#stacks=minimal&distro=alpine");
  await pick(later, "nginx");
  await later.reload();
  await expect(distro(later)).toHaveAccessibleName(/Alpine/);
  await expect(app(later, "nginx")).toBeChecked();
  await later.keyboard.press("u");
  await expect(summary(later)).toHaveText(mine);
  await later.reload();
  await expect(summary(later)).toHaveText(mine);
  await expect(later.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("a link that only names a distro takes the own setup there, and back", async ({ page }) => {
  await page.goto("/dashboard#distro=alpine");
  await expect(distro(page)).toHaveAccessibleName(/Alpine/);
  await expect(page).toHaveURL(/\/dashboard$/);
  await stack(page, "Terminal").click();
  const before = await summary(page).innerText();

  await page.goto("/dashboard#distro=manjaro");
  await expect(distro(page)).toHaveAccessibleName(/Arch/);
  await expect(toast(page)).toContainText("Now for Arch");
  await expect(stack(page, "Terminal")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("u");
  await expect(distro(page)).toHaveAccessibleName(/Alpine/);
  await expect(summary(page)).toHaveText(before);
});

test("two tabs work on the same setup", async ({ page, context }) => {
  await page.goto("/dashboard");
  const other = await context.newPage();
  await other.goto("/dashboard");
  await stack(page, "Terminal").click();
  const both = await summary(page).innerText();
  await expect(summary(other)).toHaveText(both);
  await pick(other, "firefox");
  await expect(app(page, "firefox")).toBeChecked();
  await page.keyboard.press("u");
  await expect(app(other, "firefox")).not.toBeChecked();
  await expect(summary(other)).toHaveText(both);
});

test("a name that is empty or has hidden characters never costs the setup", async ({ page }) => {
  await page.goto("/dashboard");
  await stack(page, "Base").click();
  const before = await summary(page).innerText();
  const name = page.getByRole("textbox", { name: "Setup name" });
  await name.fill("");
  await page.reload();
  await expect(summary(page)).toHaveText(before);
  await expect(name).toHaveValue("My setup");
  await name.fill("Work\u202a\tdesk");
  await page.reload();
  await expect(name).toHaveValue("Work desk");
  await expect(summary(page)).toHaveText(before);
});

test("a stored setup that cannot be read is offered, not dropped", async ({ page }) => {
  await page.goto("/dashboard");
  await page.evaluate(() => localStorage.setItem("bootstack:setup", '{"version":1,"distro":"arch","custom":[{"manager":"apt","name":"bad name!"}]}'));
  await page.reload();
  const alert = page.getByRole("alert").filter({ hasText: "could not be read" });
  await expect(alert).toContainText("custom[0].name");
  await pick(page, "git");
  const download = page.waitForEvent("download");
  await alert.getByRole("button", { name: "Download what was stored" }).click();
  expect((await download).suggestedFilename()).toBe("bootstack-unreadable.json");
  await alert.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toBeHidden();
});

test("focus goes back to where it was when a dialog closes", async ({ page }) => {
  await page.goto("/dashboard");
  await app(page, "git").focus();
  for (const key of ["Control+k", "i", "?"]) {
    await page.keyboard.press(key);
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(app(page, "git"), key).toBeFocused();
  }
  const open = page.getByRole("button", { name: "Import or compare" });
  await open.click();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
});

test("focus moves on when the focused control goes away", async ({ page }) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Arch Linux");
  for (const id of ["git", "htop", "vlc"]) await pick(page, id);
  const plan = await openTab(page, "Plan");
  await plan.getByRole("button", { name: "Remove Git" }).focus();
  await page.keyboard.press("Enter");
  await expect(plan.getByRole("button", { name: /^(Remove|Source of) htop/ })).toBeFocused();
  await page.getByRole("button", { name: "In my setup" }).click();
  await app(page, "htop").focus();
  await page.keyboard.press("Space");
  await expect(app(page, "vlc")).toBeFocused();
});

test("the arrow keys choose a source and scroll the script", async ({ page }) => {
  await page.goto("/dashboard");
  await stack(page, "Terminal").click();
  await app(page, "chromium").focus();
  await page.keyboard.press("Enter");
  const sources = page.getByRole("group", { name: "Where Chromium comes from" });
  await sources.getByRole("radio", { name: /^Automatic/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(sources.getByRole("radio").nth(1)).toBeFocused();
  await expect(sources.getByRole("radio").nth(1)).toBeChecked();

  // The script opens at its own part, also after a shorter file was there.
  await openTab(page, "JSON");
  const script = await openTab(page, "Script");
  await expect(script.getByText("main() {", { exact: true })).toBeInViewport();
  await script.focus();
  const top = await script.evaluate((element) => element.scrollTop);
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => script.evaluate((element) => element.scrollTop)).toBeGreaterThan(top);
});

test("the palette does not cover a half-written dialog", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();
  await page.keyboard.press("i");
  const dialog = page.getByRole("dialog", { name: "Import or compare" });
  await dialog.getByRole("textbox").first().fill("firefox\nvlc");
  await page.keyboard.press("Control+k");
  await expect(dialog.getByRole("textbox").first()).toHaveValue("firefox\nvlc");
  await expect(page.getByRole("dialog")).toHaveCount(1);
});

test("what the palette adds is read out while it is open", async ({ page }) => {
  await page.goto("/dashboard");
  const dialog = await palette(page);
  await dialog.getByRole("combobox").fill("docker engine");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Added Docker Engine" })).toHaveCount(1);
});

test("several pasted lines never become one command", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/dashboard");
  const dialog = await palette(page);
  await dialog.getByRole("combobox").fill("run a command");
  await page.keyboard.press("Enter");
  const command = page.getByRole("textbox", { name: "Command" });
  const paste = async (text: string) => {
    await command.fill("");
    await page.evaluate((value) => navigator.clipboard.writeText(value), text);
    await command.press("Control+v");
  };
  await paste("rm -rf ~/.cache/fonts\nmkdir -p ~/.local/share/fonts");
  await expect(command).toHaveValue("");
  await expect(page.getByRole("alert").filter({ hasText: "One command per step" })).toBeVisible();
  await paste("sudo dnf install \\\n  git \\\n  vim\n");
  await expect(command).toHaveValue("sudo dnf install git vim");
});
