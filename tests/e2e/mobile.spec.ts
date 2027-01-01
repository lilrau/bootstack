import { app, expect, expectAccessible, pick, stack, summary, switchDistro, test, view } from "./fixtures";

test("the whole journey works on a phone", async ({ page }) => {
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.goto("/");
  expect(await overflow(), "sideways scroll").toBe(0);
  await expect(page.locator(".hero").getByRole("link", { name: "Open the builder" })).toBeInViewport({ ratio: 1 });

  await page.goto("/dashboard");
  await expect(page.getByText("Your setup is empty")).toBeVisible();
  await switchDistro(page, "Fedora");
  await stack(page, "Minimal").click();
  await page.getByLabel("Search apps").fill("steam");
  await pick(page, "steam");
  await expect(app(page, "steam")).toBeChecked();
  expect(await overflow(), "sideways scroll").toBe(0);

  await page.getByRole("button", { name: /^See the plan for 8 apps/ }).click();
  await expect(summary(page)).toHaveText("8 apps for Fedora");
  await expect(view(page).getByRole("heading", { name: "Install Fedora packages" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download script" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Copy", exact: true })).toBeInViewport({ ratio: 1 });
  await expectAccessible(page);

  // Touch has no hover: every action is in sight.
  await page.getByRole("button", { name: "Remove Steam" }).click();
  await expect(summary(page)).toHaveText("7 apps for Fedora");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download script" }).click();
  expect((await downloading).suggestedFilename()).toBe("bootstack-fedora.sh");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(app(page, "steam")).not.toBeChecked();
});

test("the header fits phones and tablets, also with a longer button", async ({ page }) => {
  await page.goto("/pt");
  const header = page.getByRole("banner");
  const button = header.getByRole("link", { name: /^(Open the builder|Continue with|Abrir o builder|Continuar com)/ });
  const fits = async () => {
    for (const width of [320, 360, 375, 390, 768, 800, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      const { left, right, top } = await button.evaluate((link) => link.getBoundingClientRect());
      expect(left, `at ${width}px`).toBeGreaterThan(0);
      expect(right, `at ${width}px`).toBeLessThanOrEqual(width - 16);
      expect(top, `at ${width}px`).toBeGreaterThanOrEqual(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `sideways scroll at ${width}px`).toBe(width);
    }
  };
  await fits();
  // A dozen, for the widest text that is likely.
  for (const key of (await page.locator("[data-app]").all()).slice(0, 12)) await key.tap();
  await expect(button).toHaveText("Continuar com 12 apps");
  await fits();
});

test("a tap on a key names the source for as long as it takes to read it", async ({ page }) => {
  await page.goto("/");
  const label = page.getByTestId("key-label");
  const firefox = page.getByRole("option", { name: /^Firefox,/ });
  await firefox.tap();
  await expect(firefox).toHaveAttribute("aria-selected", "true");
  await expect(label).toHaveText(/^Firefox.+/);
  // The second tap takes the app out again, and still says what it was about.
  await firefox.tap();
  await expect(firefox).toHaveAttribute("aria-selected", "false");
  await expect(label).toHaveText(/^Firefox.+/);
  await page.getByRole("heading", { level: 1 }).tap();
  await expect(label).toBeHidden();
});

test("the keys are big enough for a finger", async ({ page }) => {
  await page.goto("/");
  // The gaps belong to the keys, so what counts is how far apart they are.
  const [first, right, below] = await Promise.all([0, 1, 2].map((index) => page.locator("[data-app]").nth(index).boundingBox()));
  expect((right?.x ?? 0) - (first?.x ?? 0)).toBeGreaterThanOrEqual(44);
  expect((below?.y ?? 0) - (first?.y ?? 0)).toBeGreaterThanOrEqual(44);
});

test("the key of a category picks its apps and brings them into view", async ({ page }) => {
  await page.goto("/pt");
  const games = page.getByRole("group", { name: "Jogos" });
  await expect(games.getByRole("option", { name: /^Steam,/ })).not.toBeInViewport();
  // Whoever slides the keyboard a little sees the next names. This is about the last step.
  await page.locator(".keyboard-scroll").evaluate((area) => area.scrollTo({ left: 1450 }));
  await games.getByText("Jogos").tap();
  await expect(games.getByRole("option", { name: /^Steam,/ })).toBeInViewport({ ratio: 1 });
  await expect(games.locator('[data-app]:not([aria-disabled])[aria-selected="false"]')).toHaveCount(0);
  await expect(games.getByRole("option", { name: /^Jogos:/ })).toHaveAttribute("aria-selected", "true");
});

test("on a phone held sideways the distros are in the header, and cover nothing", async ({ page }) => {
  await page.goto("/pt");
  for (const key of (await page.locator("[data-app]").all()).slice(0, 12)) await key.tap();
  for (const [width, height] of [
    [568, 320],
    [667, 375],
    [844, 390],
    [932, 430],
  ] as const) {
    await page.setViewportSize({ width, height });
    const boxes = await page.locator('header a, .dock-case, .hero h1, .hero a, .hero-copy button').evaluateAll((all) =>
      all.flatMap((element) => {
        const { left, right, top, bottom } = element.getBoundingClientRect();
        return right > left ? [{ name: element.textContent || element.ariaLabel || element.className, left, right, top, bottom }] : [];
      }),
    );
    expect(boxes.length).toBeGreaterThan(6);
    for (const [index, one] of boxes.entries()) {
      expect(one.right, `${one.name} at ${width}px`).toBeLessThanOrEqual(width);
      for (const other of boxes.slice(index + 1)) {
        const apart = one.right <= other.left || other.right <= one.left || one.bottom <= other.top || other.bottom <= one.top;
        expect(apart, `${one.name} and ${other.name} at ${width}px`).toBe(true);
      }
    }
    // Something of the keyboard has to be there, or nobody would look for it.
    expect((await page.locator(".keyboard-area").boundingBox())?.y).toBeLessThan(height - 20);
  }
});

test("a long list of apps does not keep a phone from the script", async ({ page }) => {
  await page.goto("/");
  await page.locator("[data-app]:not([aria-disabled])").evaluateAll((keys) => (keys as HTMLElement[]).slice(0, 80).forEach((key) => key.click()));
  await expect(page.getByRole("banner").getByRole("link", { name: "Continue with 80 apps" })).toBeVisible();
  const { height } = (await page.locator("#plan").boundingBox()) ?? { height: Infinity };
  expect(height).toBeLessThan(2400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test("importing a list fits a phone", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Import or compare" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("git\nvlc\nhtop");
  await dialog.getByRole("button", { name: "Add 3 items" }).click();
  await expect(page.getByRole("button", { name: /^See the plan for 3 apps/ })).toBeVisible();
});

test("names from another distro can be chosen on a phone", async ({ page }) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Fedora");
  await page.getByRole("button", { name: "Import or compare" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("git 2.55.0-1\nxdg-desktop-portal-hyprland 1.3-1\ncups 2:2.4-1\nunzip 6.0-23");
  const unchecked = dialog.getByRole("region", { name: "Not in the catalog, not checked on Fedora" });
  expect((await unchecked.getByRole("button", { name: "Choose all" }).boundingBox())?.height, "the long title must not squeeze the button").toBeLessThan(30);
  await unchecked.getByText("cups").click();
  await expect(unchecked.getByRole("checkbox", { name: "cups" })).toBeChecked();
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  await expectAccessible(page, "[role=dialog]");
  await dialog.getByRole("button", { name: "Add 3 items" }).click();
  await expect(page.getByRole("button", { name: /^See the plan for 1 app and 2 packages/ })).toBeVisible();
});

test("the plan stays one tap away on a phone held sideways", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/dashboard");
  await stack(page, "Minimal").click();
  await expect(page.getByRole("button", { name: /^See the plan for 7 apps/ })).toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(0, 3000);
  await page.getByRole("button", { name: /^See the plan for 7 apps/ }).click();
  await expect(summary(page)).toHaveText(/^7 apps/);
});

test("the labels of the plan's buttons fit narrow phones", async ({ page }) => {
  await page.goto("/dashboard");
  await stack(page, "Minimal").click();
  for (const width of [320, 360, 375, 412]) {
    await page.setViewportSize({ width, height: 740 });
    await page.getByRole("button", { name: /^See the plan/ }).click();
    for (const tab of ["Plan", "Script", "README"]) {
      await page.getByRole("tab", { name: tab, exact: true }).click();
      const download = page.getByRole("button", { name: /^Download/ });
      await expect(download).toBeVisible();
      const spare = await download.evaluate((button) => {
        const texts = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
        const shown: DOMRect[] = [];
        while (texts.nextNode()) {
          // Text for screen readers is there too, clipped to one pixel.
          if ((texts.currentNode.parentElement?.getBoundingClientRect().width ?? 0) <= 1) continue;
          const range = document.createRange();
          range.selectNodeContents(texts.currentNode);
          shown.push(range.getBoundingClientRect());
        }
        const { left, right } = button.getBoundingClientRect();
        return Math.min(...shown.map((rect) => Math.min(rect.left - left, right - rect.right)));
      });
      expect(spare, `${tab} at ${width}px`).toBeGreaterThanOrEqual(4);
    }
    await page.getByRole("button", { name: "Close" }).click();
  }
});
