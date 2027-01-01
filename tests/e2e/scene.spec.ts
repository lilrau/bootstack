import type { Page } from "@playwright/test";
import { app, expect, test } from "./fixtures";

// Small and one at a time, because without a graphics card each of these keeps all processor cores busy.
test.use({ viewport: { width: 700, height: 600 } });
// That also makes them slow when the machine has other work.
test.describe.configure({ mode: "default", timeout: 120_000 });

const canvas = (page: Page) => page.locator(".scene-canvas");
const option = (page: Page, name: string) => page.getByRole("option", { name: new RegExp(`^${name},`) });

/** The scene stays off without a graphics card. This lets it start anyway, and counts what it draws. */
async function allowSoftware(page: Page) {
  await page.addInitScript(() => {
    const canvases = HTMLCanvasElement.prototype;
    const original = canvases.getContext as (this: HTMLCanvasElement, kind: string, options?: object) => RenderingContext | null;
    canvases.getContext = function (this: HTMLCanvasElement, kind: string, options?: object) {
      return original.call(this, kind, { ...options, failIfMajorPerformanceCaveat: false });
    } as typeof canvases.getContext;
    const gl = WebGL2RenderingContext.prototype;
    const parameter = gl.getParameter;
    gl.getParameter = function (name: number) {
      const value: unknown = parameter.call(this, name);
      return typeof value === "string" && value.includes("SwiftShader") ? "A graphics card" : value;
    };
    // The keys. What the light of the room is made of has an index, and is only drawn once.
    const draw = gl.drawArraysInstanced;
    const counter = window as unknown as { draws: number };
    counter.draws = 0;
    gl.drawArraysInstanced = function (...values) {
      counter.draws += 1;
      draw.apply(this, values);
    };
  });
}
const draws = (page: Page) => page.evaluate(() => (window as unknown as { draws: number }).draws);
/** Waits until the scene has nothing left to move. */
const settle = async (page: Page) => {
  let before = -1;
  await expect
    .poll(
      async () => {
        const now = await draws(page);
        const still = now === before && now > 0;
        before = now;
        return still;
      },
      { intervals: [600], timeout: 40_000 },
    )
    .toBe(true);
};

test("the 3D keyboard picks apps like the flat one, and draws only when something moves", async ({ page }) => {
  await allowSoftware(page);
  await page.goto("/");
  await expect(canvas(page)).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  await settle(page);

  // The scene marks the key that has the focus.
  await option(page, "Git").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("key-ring")).toBeVisible();
  const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label")?.split(",")[0] ?? "");
  expect(focused).not.toBe("Git");
  await expect(page.getByTestId("key-label")).toContainText(focused);
  await settle(page);

  // The keyboard slides a little for the mouse. Whatever key it names then is the one a click picks.
  const ring = await page.getByTestId("key-ring").boundingBox();
  if (!ring) throw new Error("The key is not on screen");
  await page.mouse.move(ring.x + ring.width / 2, ring.y + ring.height / 2);
  await settle(page);
  const name = (await page.getByTestId("key-label").locator("span").first().textContent()) ?? "";
  await page.mouse.down();
  await page.mouse.up();
  await expect(option(page, name)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".hero").getByRole("link", { name: "Continue with 1 app" })).toBeVisible();
  await settle(page);
  const still = await draws(page);
  await page.waitForTimeout(700);
  expect(await draws(page)).toBe(still);
});

test("every key of the 3D keyboard can be reached, also those under the window", async ({ page }) => {
  await allowSoftware(page);
  await page.goto("/");
  await expect(canvas(page)).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  await settle(page);
  // The last key of the first category is in the near left corner.
  const corner = page.getByRole("group", { name: "Web" }).getByRole("option").last();
  await corner.focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowDown");
  await expect(corner).toBeFocused();
  await settle(page);
  const ring = await page.getByTestId("key-ring").boundingBox();
  if (!ring) throw new Error("The key is not marked");
  expect(ring.y).toBeGreaterThan(72);
  expect(ring.y + ring.height).toBeLessThan(600 - 70);
  await page.mouse.click(ring.x + ring.width / 2, ring.y + ring.height / 2);
  await expect(corner).toHaveAttribute("aria-selected", "true");
});

test("a large window is exactly the first screen, with every app of the 3D keyboard in it", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await allowSoftware(page);
  await page.goto("/");
  await expect(canvas(page)).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  await settle(page);
  expect(await canvas(page).evaluate((element) => element.getBoundingClientRect().height)).toBe(720);
  const last = page.getByRole("group", { name: "Web" }).getByRole("option").last();
  await last.focus();
  const ring = await page.getByTestId("key-ring").boundingBox();
  if (!ring) throw new Error("The key is not marked");
  expect(ring.y).toBeGreaterThan(300);
  expect(ring.y + ring.height).toBeLessThanOrEqual(720);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  // Here the scene lies behind the whole story, and nothing of that may take the click.
  await page.mouse.move(ring.x + ring.width / 2, ring.y + ring.height / 2);
  await settle(page);
  const name = (await page.getByTestId("key-label").locator("span").first().textContent()) ?? "";
  await page.mouse.down();
  await page.mouse.up();
  await expect(option(page, name)).toHaveAttribute("aria-selected", "true");
});

test("a click on the key of a category in the 3D keyboard picks all of its apps", async ({ page }) => {
  await allowSoftware(page);
  await page.goto("/");
  await expect(canvas(page)).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  await settle(page);
  const group = page.getByRole("group", { name: "Development" });
  const all = group.getByRole("option", { name: /^Development:/ });
  await group.locator("[data-app]").first().focus();
  await page.keyboard.press("ArrowUp");
  await expect(all).toBeFocused();
  await settle(page);
  const ring = await page.getByTestId("key-ring").boundingBox();
  if (!ring) throw new Error("The key is not marked");
  await page.mouse.click(ring.x + ring.width / 2, ring.y + ring.height / 2);
  await expect(all).toHaveAttribute("aria-selected", "true");
  await expect(group.locator('[data-app]:not([aria-disabled])[aria-selected="false"]')).toHaveCount(0);
});

test("the 3D keyboard tells the story down to the Enter key, which opens the builder", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 640 });
  await allowSoftware(page);
  await page.goto("/");
  await expect(canvas(page)).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  await option(page, "Git").evaluate((key: HTMLElement) => key.click());
  const steps = page.getByRole("navigation", { name: "Steps" });
  await steps.getByRole("link", { name: "Script" }).click();
  await expect(steps.getByRole("link", { name: "Script" })).toHaveAttribute("aria-current", "step");
  await expect(page.locator("#script .moment-copy")).toHaveCSS("opacity", "1");
  await expect(page.locator("#plan .moment-copy")).toHaveCSS("opacity", "0");
  // The canvas stays in the window, and what it shows is still there to be read.
  expect(await canvas(page).evaluate((element) => element.getBoundingClientRect().top)).toBe(0);
  await expect(page.locator("#script code")).toHaveText(["sudo apt-get install"]);

  // The link lies over the key, wherever the scene draws it.
  await steps.getByRole("link", { name: "Enter" }).click();
  await expect(page.locator(".enter-key")).toHaveAttribute("data-here", "", { timeout: 20_000 });
  await settle(page);
  const enter = await page.locator(".enter-key").boundingBox();
  if (!enter) throw new Error("Enter is not on screen");
  expect(enter.x).toBeGreaterThan(300);
  expect(enter.x + enter.width).toBeLessThan(1100);
  expect(enter.width).toBeGreaterThan(200);
  const left = await page.evaluate(() => window.scrollY);
  await page.mouse.click(enter.x + enter.width / 2, enter.y + enter.height / 2);
  // Without a graphics card the scene leaves little time for the next page. With one this takes a third of a second.
  await expect(page).toHaveURL(/dashboard/, { timeout: 20_000 });
  await expect(app(page, "git")).toBeChecked();

  // The way back ends at the same key, although the page is much shorter until the scene is there.
  await page.goBack();
  await expect(canvas(page)).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  await expect(page.locator(".enter-key")).toHaveAttribute("data-here", "", { timeout: 20_000 });
  expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(left, -1);
  // Without a graphics card from here on, the same step goes on in its flat version.
  await canvas(page).evaluate((element) => (element as HTMLCanvasElement).getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext());
  await expect(canvas(page)).not.toHaveAttribute("data-ready");
  await expect(page.locator("#enter").getByRole("heading")).toBeInViewport();
  await expect(page.locator("#enter").getByRole("link", { name: "Continue with 1 app" })).toBeInViewport();
});

test("Enter works as soon as the small keyboard is closed, and stays under a pointer at its edge", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await allowSoftware(page);
  await page.goto("/");
  await expect(canvas(page)).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  // The story is laid out by now, and another window needs it anew.
  await settle(page);
  await page.waitForTimeout(700);
  await page.setViewportSize({ width: 1100, height: 640 });
  await settle(page);
  await page.getByRole("navigation", { name: "Steps" }).getByRole("link", { name: "Ready" }).click();
  const key = page.locator(".enter-key");
  await expect(key).toHaveAttribute("data-here", "", { timeout: 20_000 });
  await settle(page);
  const before = await key.boundingBox();
  if (!before) throw new Error("Enter is not on screen");
  expect(before.width).toBeGreaterThan(200);
  const [x, y] = [before.x + before.width / 2, before.y + before.height / 2];
  await page.mouse.move(x, y);
  await settle(page);
  // The key rises to the pointer. If the link rose too, it would slip away from a pointer at its edge.
  expect(await key.boundingBox()).toEqual(before);
  await page.mouse.click(x, y);
  await expect(page).toHaveURL(/dashboard/);
});

test("the story ends at the name of the author, with every contact on its key", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 640 });
  await allowSoftware(page);
  await page.goto("/");
  await expect(canvas(page)).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  await page.evaluate(() => document.getElementById("author")?.scrollIntoView({ behavior: "instant" }));
  const contacts = page.locator(".contact");
  await expect(contacts.first()).toHaveAttribute("data-here", "", { timeout: 30_000 });
  await settle(page);
  // Nothing of the setup lies over it.
  await expect(page.locator(".dock-case")).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Steps" })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Designed and built by Raul Souza" })).toBeInViewport();
  // The camera stands still, so a second look finds each link in the same place, and nothing over it.
  const found = await contacts.evaluateAll((links) =>
    links.map((link) => {
      const { left, right, top, bottom } = link.getBoundingClientRect();
      return { name: link.textContent, inside: left > 0 && right < innerWidth && top > 72 && bottom < innerHeight, free: link.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)) };
    }),
  );
  expect(found).toEqual(["Portfolio", "LinkedIn", "GitHub", "Email"].map((name) => ({ name, inside: true, free: true })));
  // A letter of the name goes down with the same key of a real keyboard, and then the scene rests again.
  const still = await draws(page);
  await page.keyboard.press("z");
  await expect.poll(() => draws(page), { timeout: 20_000 }).toBeGreaterThan(still);
  // Further down the keys are gone, and so are their links.
  const before = await contacts.first().boundingBox();
  await page.evaluate(() => window.scrollBy({ top: 500, behavior: "instant" }));
  const height = await page.evaluate(() => (document.querySelector(".story")?.getBoundingClientRect().bottom ?? 0) - innerHeight);
  await expect.poll(async () => ((await contacts.first().boundingBox())?.y ?? 0) - (before?.y ?? 0)).toBeCloseTo(Math.min(0, height), 0);
});

test("the scene ends with the story", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 640 });
  await allowSoftware(page);
  await page.goto("/");
  await expect(canvas(page)).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  const ends = await page.evaluate(() => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    return [document.querySelector(".scene-canvas"), document.querySelector(".story")].map((element) => element?.getBoundingClientRect().bottom ?? 0);
  });
  expect(ends[0]).toBeCloseTo(ends[1] ?? 0, 0);
});

test("whoever asks for less motion gets the flat keyboard, without the code of the scene", async ({ page }) => {
  await allowSoftware(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.waitForTimeout(800);
  // The other layout is another scene, and asks for the same.
  await page.setViewportSize({ width: 1100, height: 600 });
  await page.waitForTimeout(1500);
  await expect(canvas(page)).not.toHaveAttribute("data-ready");
  expect(await page.evaluate(() => (window as unknown as { __THREE__?: string }).__THREE__)).toBeUndefined();
  await option(page, "Firefox").click();
  await expect(option(page, "Firefox")).toHaveAttribute("aria-selected", "true");
});

test("the flat keyboard comes back when the graphics card is lost", async ({ page }) => {
  await allowSoftware(page);
  await page.goto("/");
  await expect(canvas(page)).toHaveAttribute("data-ready", "true", { timeout: 40_000 });
  await canvas(page).evaluate((element) => (element as HTMLCanvasElement).getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext());
  await expect(canvas(page)).not.toHaveAttribute("data-ready");
  await option(page, "Firefox").click();
  await expect(option(page, "Firefox")).toHaveAttribute("aria-selected", "true");
});

test("a machine that would draw it without a graphics card keeps the flat keyboard", async ({ page }) => {
  await page.goto("/");
  await page.waitForTimeout(1500);
  const renderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const details = gl?.getExtension("WEBGL_debug_renderer_info");
    return gl && details ? String(gl.getParameter(details.UNMASKED_RENDERER_WEBGL)) : "none";
  });
  test.skip(!/none|swiftshader|llvmpipe/i.test(renderer), "This machine has a graphics card");
  await expect(canvas(page)).not.toHaveAttribute("data-ready");
});
