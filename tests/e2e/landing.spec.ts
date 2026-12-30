import { CATALOG } from "@bootstack/core";
import { test as plain, type Page } from "@playwright/test";
import { app, distro, expect, expectAccessible, summary, test } from "./fixtures";

const square = (page: Page, name: string) => page.getByRole("option", { name: new RegExp(`^${name},`) });
const topOf = (page: Page, id: string) => page.locator(`#${id}`).evaluate((section) => Math.round(section.getBoundingClientRect().top));

test("every link on the landing page leads somewhere", async ({ page, request }) => {
  await page.goto("/");
  const links = await page.locator("a").evaluateAll((anchors) => anchors.map((anchor) => (anchor as HTMLAnchorElement).href));
  expect(links.length).toBeGreaterThan(15);
  for (const link of new Set(links)) {
    const url = new URL(link);
    expect(["http:", "https:", "mailto:"]).toContain(url.protocol);
    if (url.origin !== new URL(page.url()).origin) continue;
    expect((await request.get(url.pathname)).status(), link).toBe(200);
    if (url.hash && url.pathname === "/") await expect(page.locator(url.hash), link).toHaveCount(1);
  }
});

test("the wall shows where a distro gets each app, and starts a setup", async ({ page }) => {
  await page.goto("/");
  const wall = page.getByRole("listbox", { name: `${CATALOG.length} apps` });
  await expect(wall.getByRole("option")).toHaveCount(CATALOG.length);
  // Each square carries the logo of its app, or its initials.
  await expect(wall.getByRole("option").filter({ has: page.locator("svg use[href^='/brand-icons.svg#'], [data-initials]") })).toHaveCount(CATALOG.length);
  await page.getByRole("button", { name: "Debian" }).click();
  const firefox = wall.getByRole("option", { name: /^Firefox,/ });
  await expect(firefox).toHaveAccessibleName("Firefox, firefox-esr from Debian repositories");
  await page.getByRole("button", { name: "Arch" }).click();
  await expect(firefox).toHaveAccessibleName("Firefox, firefox from Arch repositories");

  await firefox.click();
  await expect(firefox).toHaveAttribute("aria-selected", "true");
  // The wall is one tab stop; arrows move between squares.
  await expect(firefox).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await page.getByRole("main").getByRole("link", { name: "Continue with 2 apps" }).click();
  await expect(distro(page)).toHaveAccessibleName(/Arch/);
  await expect(app(page, "firefox")).toBeChecked();
  await expect(app(page, "chromium")).toBeChecked();
  await expect(summary(page)).toHaveText("2 apps for Arch Linux");
});

test("every button to the builder takes along what was picked on the wall", async ({ page }) => {
  await page.goto("/");
  const header = page.getByRole("banner").getByRole("link", { name: /^(Build your setup|Continue with)/ });
  const footer = page.getByRole("contentinfo").getByRole("link", { name: /^(Build your setup|Continue with)/ });
  await expect(header).toHaveAttribute("href", "/dashboard");
  await page.getByRole("button", { name: "Fedora" }).click();
  for (const link of [header, footer]) await expect(link).toHaveAttribute("href", "/dashboard#distro=fedora");
  await square(page, "Firefox").click();
  await square(page, "VLC").click();
  for (const link of [header, footer]) {
    await expect(link).toHaveText("Continue with 2 apps");
    await expect(link).toHaveAttribute("href", "/dashboard#apps=firefox,vlc&distro=fedora");
  }
  await header.click();
  await expect(summary(page)).toHaveText("2 apps for Fedora");
  await page.goBack();
  await expect(page.getByRole("option", { selected: true })).toHaveCount(2);
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(header).toHaveText("Build your setup");
});

test("the builder starts on the distro chosen on the wall, also without an app", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Fedora" }).click();
  await page.getByRole("main").getByRole("link", { name: "Build your setup" }).click();
  await expect(distro(page)).toHaveAccessibleName(/Fedora/);
});

test("the counts above the wall cover every square", async ({ page }) => {
  await page.goto("/");
  for (const [name, list] of [
    ["Ubuntu", "Where Ubuntu gets them"],
    ["RHEL", "Where RHEL gets them"],
  ] as const) {
    await page.getByRole("button", { name }).click();
    const counts = await page.getByRole("list", { name: list }).first().getByRole("listitem").allTextContents();
    expect(counts.reduce((sum, count) => sum + Number.parseInt(count, 10), 0)).toBe(CATALOG.length);
    await expect(page.locator('.wall-cell[data-source="none"]')).toHaveCount(Number.parseInt(counts.at(-1) ?? "", 10));
    expect(counts.at(-1)).toContain("not available");
  }
});

test("a square with the focus looks different from a chosen one", async ({ page }) => {
  await page.goto("/");
  await square(page, "Firefox").click();
  await page.keyboard.press("ArrowDown");
  // The ring of a chosen square ends 4 pixels out.
  const gap = await page.locator(".wall-cell:focus-visible").evaluate((cell) => Number.parseFloat(getComputedStyle(cell).outlineOffset));
  expect(gap).toBeGreaterThan(4);
});

test("the label of every square stays inside the wall", async ({ page }) => {
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await square(page, "Firefox").focus();
    await expect(page.getByTestId("wall-label")).toBeVisible();
    const outside = await page.evaluate(async () => {
      const wall = document.querySelector('[role="listbox"]')?.getBoundingClientRect();
      const found: string[] = [];
      for (const cell of document.querySelectorAll<HTMLElement>("[data-app]")) {
        cell.focus({ preventScroll: true });
        await new Promise(requestAnimationFrame);
        const label = document.querySelector('[data-testid="wall-label"]')?.getBoundingClientRect();
        const { left, right } = cell.getBoundingClientRect();
        if (!wall || !label || label.left < wall.left - 0.5 || label.right > wall.right + 0.5 || label.left > right || label.right < left) found.push(cell.ariaLabel ?? "");
      }
      return found;
    });
    expect(outside, `at ${width}px`).toEqual([]);
  }
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`links to a section stop under the header and take the focus along, reduced motion: ${reducedMotion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto("/");
    const links = page.getByRole("navigation", { name: "Main" });
    for (const [name, id] of [
      ["Import", "import"],
      ["Terminal", "terminal"],
    ] as const) {
      await links.getByRole("link", { name }).press("Enter");
      await expect.poll(() => topOf(page, id)).toBe(56);
    }
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Copy the command" })).toBeFocused();

    // Next.js ignores Back to an entry it did not write, which would leave the builder on the screen.
    await page.getByRole("banner").getByRole("link", { name: "Build your setup" }).click();
    await expect(page.getByText("Nothing chosen yet")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#terminal")).toBeInViewport();
  });
}

test("the picture of the terminal app fills its row on a tablet", async ({ page }) => {
  await page.goto("/");
  const view = page.getByRole("tabpanel");
  for (const width of [640, 768, 1023, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const [row, frame] = [await view.boundingBox(), await view.getByRole("img").boundingBox()];
    const used = (frame?.width ?? 0) / (row?.width ?? 1);
    expect(used, `at ${width}px`).toBeGreaterThan(0.85);
    expect(used, `at ${width}px`).toBeLessThanOrEqual(1);
  }
});

test("a link preview describes the page it leads to", async ({ page }) => {
  for (const path of ["/", "/dashboard"]) {
    await page.goto(path);
    const content = (name: string) => page.locator(`meta[property="${name}"], meta[name="${name}"]`).first().getAttribute("content");
    for (const site of ["og", "twitter"]) {
      expect(await content(`${site}:title`)).toBe(await page.title());
      expect(await content(`${site}:description`)).toBe(await content("description"));
      expect(await content(`${site}:image`)).toContain("/opengraph-image.png");
    }
    // Without it, the address of the link counts.
    await expect(page.locator('meta[property="og:url"]')).toHaveCount(0);
  }
});

test("the other buttons of the landing page do something", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByRole("button", { name: "Copy repository link" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("https://github.com/");

  const root = page.locator("html");
  const before = await root.getAttribute("class");
  await page.getByRole("button", { name: /Switch between light and dark/ }).click();
  await expect(root).not.toHaveAttribute("class", before ?? "");

  await page.getByRole("link", { name: "Import a package list" }).click();
  await expect(page.getByRole("dialog", { name: "Import or compare" })).toBeVisible();
});

test("the site serves the CLI and the schema it advertises", async ({ request }) => {
  const cli = await request.get("/cli/bootstack.mjs");
  expect(cli.status()).toBe(200);
  expect(await cli.text()).toMatch(/^#!\/usr\/bin\/env node/);
  const schema = (await (await request.get("/schema/profile.v1.json")).json()) as { required: string[]; anyOf: unknown[]; properties: Record<string, unknown> };
  expect(schema.required).toEqual(["version"]);
  expect(schema.anyOf).toEqual([{ required: ["distro"] }, { required: ["extends"] }]);
  expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(["stacks", "exclude", "steps"]));
});

test("the first Tab offers to skip the header", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("main").getByRole("link", { name: "Build your setup" })).toBeFocused();
});

for (const theme of ["light", "dark"] as const) {
  test(`has no accessibility violations in the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/");
    await expectAccessible(page);
  });
}

// Without the shared fixture, which fails on any 404.
plain("an unknown address offers a way back", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Nothing at this address" })).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("main").getByRole("link", { name: "Build your setup" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();
});
