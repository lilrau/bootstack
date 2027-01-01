import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";

/** Every test fails if the page logs an error or a request fails, whatever else it checks. */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on("console", (message) => {
        // Chrome says this about itself when it draws WebGL without a graphics card.
        if (message.text().includes("GPU stall due to ReadPixels")) return;
        if (message.type() === "error" || message.type() === "warning") problems.push(`console: ${message.text()}`);
      });
      page.on("pageerror", (error) => problems.push(`exception: ${error.message}`));
      page.on("requestfailed", (request) => {
        // Next.js cancels prefetches when the page changes.
        if (request.failure()?.errorText !== "net::ERR_ABORTED") problems.push(`failed: ${request.url()}`);
      });
      page.on("response", (response) => {
        if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
      });
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Checks the page, or only a part of it: the catalog has thousands of elements and needs a scan only once. */
export async function expectAccessible(page: Page, part?: string) {
  // Colors are only final once transitions end.
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
  const scan = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  const { violations } = await (part ? scan.include(part) : scan).analyze();
  expect(violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** The checkbox of a catalog app, by its ID. It is visually hidden, so `pick` clicks its row. */
export const app = (page: Page, id: string) => page.locator(`#pick-${id}`);
export const pick = (page: Page, id: string) => page.locator("label", { has: app(page, id) }).click();

/** The button at the end of an app's row, which opens its details. */
export const details = (page: Page, id: string) => page.locator("li", { has: app(page, id) }).getByRole("button", { name: /^Details and sources of/ });

/** A stack in the side column, or in the strip that replaces it on small screens. */
export const stack = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name}`), pressed: undefined }).and(page.locator("[aria-pressed]:visible"));

export const distro = (page: Page) => page.getByRole("button", { name: /^Distro:/ });
export async function switchDistro(page: Page, name: string) {
  await distro(page).click();
  await page.getByRole("menuitemradio", { name: new RegExp(`^${name}`) }).click();
  await expect(distro(page)).toHaveAccessibleName(new RegExp(name));
}

/** A toast, as opposed to the line that only screen readers get. */
export const toast = (page: Page) => page.locator("[data-sonner-toast]");

/** What the setup panel says about itself: "12 apps, 1 step for Fedora". */
export const summary = (page: Page) => page.getByTestId("setup-summary");
export const view = (page: Page) => page.getByRole("tabpanel");
export async function openTab(page: Page, name: "Plan" | "Script" | "JSON" | "README") {
  await page.getByRole("tab", { name }).click();
  return name === "Plan" ? view(page) : page.getByTestId("file");
}

export async function palette(page: Page) {
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await expect(dialog.getByRole("combobox")).toBeFocused();
  return dialog;
}
