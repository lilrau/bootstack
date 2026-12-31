import { CATALOG, DISTRO_LIST } from "@bootstack/core";
import { test as plain, type Page } from "@playwright/test";
import { app, distro, expect, expectAccessible, summary, test } from "./fixtures";

const key = (page: Page, name: string) => page.getByRole("option", { name: new RegExp(`^${name},`) });
const TO_BUILDER = /^(Open the builder|Continue with|Abrir o builder|Continuar com)/;
const distros = (page: Page) => page.getByRole("group", { name: /^(Your|Sua) distro$/ });

test("every link on the landing page leads somewhere", async ({ page, request }) => {
  for (const path of ["/", "/pt"]) {
    await page.goto(path);
    const links = await page.locator("a").evaluateAll((anchors) => anchors.map((anchor) => (anchor as HTMLAnchorElement).href));
    expect(links.length).toBeGreaterThan(6);
    for (const link of new Set(links)) {
      const url = new URL(link);
      expect(["http:", "https:", "mailto:"]).toContain(url.protocol);
      if (url.origin !== new URL(page.url()).origin) continue;
      expect((await request.get(url.pathname)).status(), link).toBe(200);
      if (url.hash && url.pathname === path) await expect(page.locator(url.hash), link).toHaveCount(1);
    }
  }
});

test("each language is a page of its own, and says so", async ({ page }) => {
  for (const [path, lang, title] of [
    ["/", "en", "(Re)install Linux without starting over"],
    ["/pt", "pt-BR", "(Re)construa o Linux sem começar do zero"],
  ] as const) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    for (const other of ["en", "pt-BR", "x-default"]) await expect(page.locator(`link[rel="alternate"][hreflang="${other}"]`)).toHaveCount(1);
    expect(new URL((await page.locator('link[rel="canonical"]').getAttribute("href")) ?? "").pathname).toBe(path);
  }
});

for (const [path, before, distroName, after] of [
  ["/", "(Re)install Linux without starting over", "Arch", "(Re)install Arch Linux without starting over"],
  ["/pt", "(Re)construa o Linux sem começar do zero", "openSUSE", "(Re)construa o openSUSE sem começar do zero"],
] as const) {
  test(`the title of ${path} names the distro that was chosen, and nothing moves for it`, async ({ page }) => {
    await page.goto(path);
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    const title = page.getByRole("heading", { level: 1 });
    const button = page.locator(".hero").getByRole("link", { name: TO_BUILDER });
    for (const width of [390, 700, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      // On the page and not in the window, because a click may scroll.
      const where = () => button.evaluate((link) => [link.getBoundingClientRect().left, link.getBoundingClientRect().top + window.scrollY]);
      const place = await where();
      for (const entry of await distros(page).getByRole("button").all()) {
        await entry.click();
        expect(await where(), `${await title.textContent()} at ${width}px`).toEqual(place);
        const lines = await title.locator("> span").evaluateAll((spans) => spans.map((span) => span.getBoundingClientRect().right));
        expect(Math.max(...lines), `${await title.textContent()} at ${width}px`).toBeLessThanOrEqual(width);
      }
    }
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(title).toHaveText(before);
    await distros(page).getByRole("button", { name: distroName }).click();
    await expect(title).toHaveText(after);
  });
}

plain("the title and the way to the builder need no JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/pt");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".hero").getByRole("link", { name: "Abrir o builder" })).toHaveAttribute("href", "/dashboard");
  await context.close();
});

test("the keyboard shows where a distro gets each app, and starts a setup", async ({ page }) => {
  await page.goto("/");
  const keyboard = page.getByRole("listbox", { name: `${CATALOG.length} apps` });
  await expect(keyboard.locator("[data-app]")).toHaveCount(CATALOG.length);
  // And one more per category, for all of its apps.
  await expect(keyboard.getByRole("option")).toHaveCount(CATALOG.length + (await keyboard.getByRole("group").count()));
  // Each key carries the logo of its app, or its initials.
  await expect(keyboard.getByRole("option").filter({ has: page.locator(".key-logo, [data-initials]") })).toHaveCount(CATALOG.length);
  await distros(page).getByRole("button", { name: "Debian" }).click();
  await expect(page.locator("[data-scene]")).toHaveAttribute("data-scene", "debian");
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", /^(#b8095e|rgb\(184, 9, 94\))$/);
  await expect(key(page, "Firefox")).toHaveAccessibleName("Firefox, firefox-esr from Debian repositories");
  await distros(page).getByRole("button", { name: "Arch" }).click();
  await expect(key(page, "Firefox")).toHaveAccessibleName("Firefox, firefox from Arch repositories");

  await key(page, "Firefox").click();
  await expect(key(page, "Firefox")).toHaveAttribute("aria-selected", "true");
  // The keyboard is one tab stop; arrows move between keys.
  await expect(key(page, "Firefox")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(key(page, "Git")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await page.locator(".hero").getByRole("link", { name: "Continue with 2 apps" }).click();
  await expect(distro(page)).toHaveAccessibleName(/Arch/);
  await expect(app(page, "firefox")).toBeChecked();
  await expect(app(page, "chromium")).toBeChecked();
  await expect(summary(page)).toHaveText("2 apps for Arch Linux");
});

test("the key of a category picks all of its apps, and takes them out again", async ({ page }) => {
  await page.goto("/");
  const group = page.getByRole("group", { name: "Shell" });
  const all = group.getByRole("option", { name: /^Shell:/ });
  const picked = page.locator('[data-app][aria-selected="true"]');
  const here = group.locator("[data-app]:not([aria-disabled])");
  const count = await here.count();
  // One app from somewhere else, one from the category, and Ubuntu lacks some of it.
  await key(page, "Git").click();
  await here.nth(2).click();
  expect(count).toBeLessThan(await group.locator("[data-app]").count());
  await expect(all).toHaveAccessibleName(`Shell: 1 of ${count} apps picked`);
  await expect(all).toHaveAttribute("aria-selected", "false");
  await all.hover();
  await expect(page.getByTestId("key-label")).toHaveText(`ShellPick all ${count}`);

  await all.click();
  await expect(all).toHaveAttribute("aria-selected", "true");
  await expect(picked).toHaveCount(count + 1);
  await expect(page.getByTestId("key-label")).toHaveText(`ShellUnpick all ${count}`);
  await expect(page.locator(".hero").getByRole("link", { name: `Continue with ${count + 1} apps` })).toBeVisible();
  // Without one of them there is something left to pick.
  await here.first().click();
  await expect(all).toHaveAttribute("aria-selected", "false");

  // The same from the keyboard: it is above the first app, and next to the other categories.
  await group.locator("[data-app]").first().focus();
  await page.keyboard.press("ArrowUp");
  await expect(all).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picked).toHaveCount(count + 1);
  await page.keyboard.press("Space");
  await expect(picked).toHaveCount(1);
  await expect(key(page, "Git")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(group.locator("[data-app]").first()).toBeFocused();
});

test("the arrows go through the keys of the categories", async ({ page }) => {
  await page.goto("/");
  const keys = page.locator("[data-category]");
  await keys.first().focus();
  for (let index = 1; index < (await keys.count()); index += 1) {
    await page.keyboard.press("ArrowRight");
    await expect(keys.nth(index)).toBeFocused();
  }
});

test("typing finds a key", async ({ page }) => {
  await page.goto("/");
  await key(page, "Firefox").focus();
  await page.keyboard.type("vscode");
  await expect(key(page, "Visual Studio Code")).toBeFocused();
  await page.waitForTimeout(1000);
  await page.keyboard.type("gimp");
  await expect(key(page, "GIMP")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(key(page, "GIMP")).toHaveAttribute("aria-selected", "true");
});

test("a choice lasts through a change of language and the way back from the builder", async ({ page }) => {
  await page.goto("/");
  const links = page.getByRole("link", { name: TO_BUILDER });
  for (const link of await links.all()) await expect(link).toHaveAttribute("href", "/dashboard");
  await distros(page).getByRole("button", { name: "Fedora" }).click();
  for (const link of await links.all()) await expect(link).toHaveAttribute("href", "/dashboard#distro=fedora");
  await key(page, "Firefox").click();
  await key(page, "VLC").click();
  for (const link of await links.all()) {
    await expect(link).toHaveText("Continue with 2 apps");
    await expect(link).toHaveAttribute("href", "/dashboard#apps=firefox,vlc&distro=fedora");
  }

  await page.getByRole("link", { name: "PT, Português" }).click();
  await expect(page).toHaveURL(/\/pt$/);
  await expect(page.locator("[data-scene]")).toHaveAttribute("data-scene", "fedora");
  await expect(page.getByRole("option", { selected: true })).toHaveCount(2);
  await page.getByRole("banner").getByRole("link", { name: "Continuar com 2 apps" }).click();
  await expect(summary(page)).toHaveText("2 apps for Fedora");
  await page.goBack();
  await expect(page.getByRole("option", { selected: true })).toHaveCount(2);
  await page.getByRole("button", { name: "Limpar" }).click();
  await expect(page.getByRole("banner").getByRole("link", { name: "Abrir o builder" })).toBeVisible();
});

test("an app that a distro lacks cannot be picked, and comes back with the next distro", async ({ page }) => {
  await page.goto("/");
  await key(page, "HTTPie").click();
  await expect(page.getByRole("banner").getByRole("link", { name: "Continue with 1 app" })).toBeVisible();
  await distros(page).getByRole("button", { name: "RHEL" }).click();
  await expect(key(page, "HTTPie")).toHaveAccessibleName("HTTPie, not available on RHEL");
  await expect(page.getByRole("banner").getByRole("link", { name: "Open the builder" })).toHaveAttribute("href", "/dashboard#distro=rhel");
  await key(page, "HTTPie").click({ force: true });
  await distros(page).getByRole("button", { name: "Ubuntu" }).click();
  await expect(key(page, "HTTPie")).toHaveAttribute("aria-selected", "true");
});

test("the example shows what a key does, and is never taken for a choice", async ({ page }) => {
  await page.goto("/");
  const lit = page.locator("[data-app][data-key]");
  await expect.poll(() => lit.count(), { timeout: 10_000 }).toBeGreaterThan(5);
  await expect(page.getByRole("option", { selected: true })).toHaveCount(0);
  await expect(page.getByRole("banner").getByRole("link", { name: "Open the builder" })).toHaveAttribute("href", "/dashboard");
  await key(page, "VLC").click();
  await expect(lit).toHaveCount(1);
});

test("the label of every key stays on the screen", async ({ page }) => {
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/pt");
    await key(page, "Firefox").focus();
    await expect(page.getByTestId("key-label")).toBeVisible();
    const outside = await page.evaluate(async () => {
      const found: string[] = [];
      for (const element of [...document.querySelectorAll<HTMLElement>("[data-app]")].filter((_, index) => index % 5 === 0)) {
        element.focus();
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const label = document.querySelector('[data-testid="key-label"]')?.getBoundingClientRect();
        if (!label || label.left < 0 || label.right > innerWidth) found.push(`${element.ariaLabel} ${label?.left} ${label?.right}`);
      }
      return found;
    });
    expect(outside, `at ${width}px`).toEqual([]);
  }
});

test("a link preview describes the page it leads to", async ({ page }) => {
  for (const path of ["/", "/pt", "/dashboard"]) {
    await page.goto(path);
    const content = (name: string) => page.locator(`meta[property="${name}"], meta[name="${name}"]`).first().getAttribute("content");
    for (const site of ["og", "twitter"]) {
      expect(await content(`${site}:title`)).toBe(await page.title());
      expect(await content(`${site}:description`)).toBe(await content("description"));
      expect(await content(`${site}:image`)).toMatch(/\/opengraph-image[^/]*\.png/);
    }
    // Without it, the address of the link counts.
    await expect(page.locator('meta[property="og:url"]')).toHaveCount(0);
  }
});

test("the story shows the apps by source, behind the commands of the distro", async ({ page }) => {
  await page.goto("/");
  const plan = page.locator("#plan");
  const script = page.locator("#script");
  // Until somebody chooses, it is about the example, and says so.
  await expect(plan.getByRole("heading", { level: 3 })).toHaveText(["Ubuntu repositories", "Vendor repository", "Flathub", "Official script"]);
  await expect(plan.getByText("These are examples.")).toBeVisible();
  await key(page, "Git").click();
  await key(page, "GIMP").click();
  await expect(plan.getByText("These are examples.")).toBeHidden();
  await expect(plan.getByRole("heading", { level: 3 })).toHaveText(["Ubuntu repositories"]);
  await expect(script.locator("code")).toHaveText(["sudo apt-get install"]);
  await distros(page).getByRole("button", { name: "Arch" }).click();
  await expect(plan.getByRole("heading", { level: 3 })).toHaveText(["Arch repositories"]);
  await expect(script.locator("code")).toHaveText(["sudo pacman -S"]);
  await expect(script.getByText("GIMP")).toHaveCount(1);
});

test("the last key is the way to the builder, with the choice", async ({ page }) => {
  await page.goto("/pt");
  const enter = page.locator("#enter").getByRole("link");
  await expect(enter).toHaveText("Abrir o builder");
  await expect(enter).toHaveAttribute("href", "/dashboard");
  await expect(page.locator("#enter")).toContainText("O builder está em inglês.");
  await key(page, "Git").click();
  await key(page, "VLC").click();
  await expect(page.getByRole("group", { name: "Um teclado com estes 2 apps" }).locator("[data-key]")).toHaveText(["Git", "VLC"]);
  await enter.click();
  await expect(summary(page)).toHaveText("2 apps for Ubuntu");
});

test("the page ends with who made it, and with the facts", async ({ page }) => {
  for (const [path, by, contacts] of [
    ["/", "Designed and built by Raul Souza", ["Portfolio", "LinkedIn", "GitHub", "Email"]],
    ["/pt", "Criado por Raul Souza", ["Portfólio", "LinkedIn", "GitHub", "E-mail"]],
  ] as const) {
    await page.goto(path);
    const author = page.getByRole("region", { name: by });
    await expect(author.getByRole("heading", { level: 2, name: by })).toBeVisible();
    await expect(author.getByRole("link")).toHaveText([...contacts]);
    // The builder shares links to one of these, and others may too.
    for (const id of ["plan", "import", "catalog", "terminal", "contribute"]) await expect(page.locator(`#${id}`), id).toHaveCount(1);
    await expect(page.locator("#catalog").getByRole("heading")).toContainText(`${CATALOG.length} apps`);
    await expect(page.locator("#catalog").getByRole("listitem")).toHaveCount(DISTRO_LIST.length);
  }
});

test("the name fits its line on every screen", async ({ page }) => {
  await page.goto("/");
  for (const width of [320, 390, 639, 640, 1024, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    const words = await page.locator(".name-case, .name-key").evaluateAll((found) => found.map((key) => key.getBoundingClientRect().right));
    expect(Math.max(...words), `at ${width}px`).toBeLessThanOrEqual(width);
  }
});

test("the command for the terminal can be copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/pt");
  await page.getByRole("button", { name: "Copiar o comando" }).click();
  await expect(page.getByRole("button", { name: "Copiado" })).toBeVisible();
  const command = await page.evaluate(() => navigator.clipboard.readText());
  expect(command).toMatch(/^curl .+\/cli\/bootstack\.mjs && node bootstack\.mjs$/);
  // What is copied is what was read.
  expect((await page.locator("#terminal code").innerText()).replace(/\s+/g, " ")).toBe(command);
});

test("whoever has a list goes straight to importing it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "I already have a package list" }).click();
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
  await expect(page.locator(".hero").getByRole("link", { name: "Open the builder" })).toBeFocused();
});

for (const path of ["/", "/pt"]) {
  test(`${path} has no accessibility violations, whatever the distro`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    await expectAccessible(page);
    await key(page, "Git").click();
    await key(page, "Firefox").click();
    // The keys themselves are the same on every floor, and scanning all of them again takes long.
    for (const entry of await distros(page).getByRole("button").all()) {
      await entry.click();
      for (const part of ["header", ".hero-copy", ".story-steps", ".dock", ".signature"]) await expectAccessible(page, part);
    }
  });
}

test("the Tab key goes through the whole page, and never to something out of sight", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/pt");
  const names: string[] = [];
  for (;;) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body) return null;
      const { left, right, top, bottom } = element.getBoundingClientRect();
      const found = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      return { name: element.ariaLabel ?? element.textContent ?? "", inside: top >= 0 && bottom <= innerHeight + 1, free: element.contains(found) || !!found?.contains(element) };
    });
    if (!at || names.length > 60) break;
    expect(at, at.name).toMatchObject({ inside: true, free: true });
    names.push(at.name);
  }
  expect(names[0]).toBe("Pular para o conteúdo");
  expect(names).toEqual(expect.arrayContaining(["Já tenho uma lista de pacotes", "openSUSE", "Portfólio", "Copiar o comando", "Documentação"]));
  // The keyboard is one stop, whatever its size.
  expect(names.length).toBeLessThan(45);
});

test("the page fits a window at 400% zoom", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await page.goto("/pt");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  // Without anything over the way to the builder.
  await page.getByRole("banner").getByRole("link", { name: "Abrir o builder" }).click();
  await expect(page).toHaveURL(/dashboard/);
});

// Without the shared fixture, which fails on any 404.
plain("an unknown address offers a way back", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Nothing at this address" })).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("main").getByRole("link", { name: "Open the builder" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();
});
