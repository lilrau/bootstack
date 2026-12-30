import type { Page } from "@playwright/test";
import { app, expect, pick, test, view } from "./fixtures";

/**
 * Starts watching elements and returns a function that names the ones that rendered again since.
 * A render that changes nothing leaves no trace in the page, but React keeps the props of an
 * element on its node, and every render makes new ones.
 */
async function watchRenders(page: Page, selector: string) {
  const watched = await page.evaluateHandle((query) => {
    const propsOf = (element: Element): unknown => {
      const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
      if (!key) throw new Error("React no longer keeps the props on the element");
      return Reflect.get(element, key);
    };
    const elements = [...document.querySelectorAll(query)].map((element) => ({ element, props: propsOf(element) }));
    return { count: elements.length, again: () => elements.filter(({ element, props }) => element.isConnected && propsOf(element) !== props).map(({ element }) => element.id || element.textContent) };
  }, selector);
  expect(await watched.evaluate(({ count }) => count)).toBeGreaterThan(30);
  return () => watched.evaluate(({ again }) => again());
}

const ROWS = "main input[id^=pick-]";
const PACKAGES = "#setup-view li li[data-source]";

test.beforeEach(async ({ page }) => {
  await page.goto("/dashboard#stacks=base,terminal,full-stack,gaming&distro=arch");
  // The first edit is not the one to watch: the page may still be settling.
  await pick(page, "vlc");
  await expect(view(page)).toContainText("VLC");
});

test("typing in the search does not draw the plan again", async ({ page }) => {
  const plan = await watchRenders(page, "[data-testid=setup-panel] li");
  await page.getByLabel("Search apps").pressSequentially("firefox");
  await expect(app(page, "vlc")).toBeHidden();
  expect(await plan()).toEqual([]);
});

test("an edit only draws what it changes", async ({ page }) => {
  const rows = await watchRenders(page, ROWS);
  const packages = await watchRenders(page, PACKAGES);
  await pick(page, "inkscape");
  await expect(view(page)).toContainText("Inkscape");
  // The row left behind gives up its place in the tab order.
  expect((await rows()).sort()).toEqual(["pick-inkscape", "pick-vlc"]);
  expect(await packages()).toEqual([]);
});
