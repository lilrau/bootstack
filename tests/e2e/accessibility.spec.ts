import { details, expect, expectAccessible, openTab, palette, stack, test, view } from "./fixtures";

const PANEL = '[aria-label="Your setup"]';
const DIALOG = '[role="dialog"]';

for (const theme of ["light", "dark"] as const) {
  test.describe(`accessibility, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.goto("/dashboard");
      await expect(page.getByText("Nothing chosen yet")).toBeVisible();
    });

    test("first visit", async ({ page }) => {
      await expectAccessible(page);
    });

    test("a full plan with advice, a source menu and app details", async ({ page }) => {
      await stack(page, "Terminal").click();
      await stack(page, "Full-stack dev").click();
      await expect(view(page).getByRole("region", { name: "Worth a look" })).toBeVisible();
      await expectAccessible(page, PANEL);
      await details(page, "git").click();
      await expectAccessible(page, 'li:has([aria-expanded="true"])');
      await view(page).getByRole("button", { name: /^Source of / }).first().click();
      await expect(page.getByRole("menuitemradio", { name: /Automatic/ })).toBeVisible();
      await expectAccessible(page, '[role="menu"]');
    });

    test("script, JSON and README", async ({ page }) => {
      await stack(page, "Full-stack dev").click();
      for (const name of ["Script", "JSON", "README"] as const) {
        await expect(await openTab(page, name)).toBeVisible();
        await expectAccessible(page, PANEL);
      }
    });

    test("command palette", async ({ page }) => {
      const dialog = await palette(page);
      await expectAccessible(page, DIALOG);
      await page.keyboard.type("dock");
      await expect(dialog.getByRole("option").first()).toBeVisible();
      await expectAccessible(page, DIALOG);
    });

    test("import with a preview", async ({ page }) => {
      await page.keyboard.press("i");
      const dialog = page.getByRole("dialog");
      await expectAccessible(page, DIALOG);
      await dialog.getByRole("textbox").fill("git 2.55.0-1\nfd 10.3.0-1\nunzip 6.0-23\nlinux 6.19-1\nodd-thing 1-1\nmy-tool-bin 1-1");
      await expect(dialog.getByRole("region", { name: "In the catalog", exact: true })).toBeVisible();
      await expectAccessible(page, DIALOG);
    });

    test("share, shortcuts, source order and a step form", async ({ page }) => {
      await stack(page, "Minimal").click();
      await page.keyboard.press("s");
      await expect(page.getByRole("dialog", { name: "Share this setup" })).toBeVisible();
      await expectAccessible(page, DIALOG);
      await page.keyboard.press("Escape");
      for (const [query, title] of [
        ["keyboard shortcuts", "Keyboard shortcuts"],
        ["source order", "Source order"],
        ["apply dotfiles", "Apply dotfiles"],
      ] as const) {
        await palette(page);
        await page.keyboard.type(query);
        await page.keyboard.press("Enter");
        await expect(page.getByRole("dialog", { name: title })).toBeVisible();
        await expectAccessible(page, DIALOG);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toBeHidden();
      }
    });
  });
}
