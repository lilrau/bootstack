import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { Download, Locator, Page } from "@playwright/test";
import { app, details, distro, expect, openTab, pick, stack, summary, switchDistro, test, toast, view } from "./fixtures";

const CLI = "packages/cli/dist/bootstack.mjs";
const cli = (...args: string[]) => execFileSync("node", [CLI, ...args], { encoding: "utf8" });
const bytes = async (download: Download) => readFileSync(await download.path());
const text = async (download: Download) => (await bytes(download)).toString("utf8");

async function download(page: Page, trigger: () => Promise<void>) {
  const downloading = page.waitForEvent("download");
  await trigger();
  return downloading;
}
const exportItem = (page: Page, name: string | RegExp) => async () => {
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name }).click();
};

test("main journey: pick apps, read the plan, change a source, download the script", async ({ page }, info) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Open the builder" }).first().click();
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();

  await switchDistro(page, "Debian");
  await pick(page, "firefox");
  await page.getByLabel("Search apps").fill("fd-find");
  await pick(page, "fd");
  await page.getByLabel("Search apps").fill("spotify");
  await pick(page, "spotify");
  await expect(summary(page)).toHaveText("3 apps for Debian");
  await expect(view(page).getByRole("heading", { name: "Install Debian packages" })).toBeVisible();
  await expect(view(page)).toContainText("firefox-esr");
  await expect(view(page)).toContainText("com.spotify.Client");

  await switchDistro(page, "Arch Linux");
  await expect(view(page)).not.toContainText("firefox-esr");
  await expect(view(page).getByRole("heading", { name: "Install Arch packages" })).toBeVisible();

  // The plan is where a source gets changed, and its commands follow.
  await page.getByRole("button", { name: "Source of Firefox: pacman" }).click();
  await page.getByRole("menuitemradio", { name: /^Flathub/ }).click();
  await expect(view(page)).toContainText("org.mozilla.firefox");
  await expect(view(page).getByRole("button", { name: "Source of Firefox: flathub" })).toBeVisible();

  const file = await download(page, () => page.getByRole("button", { name: "Download script" }).click());
  expect(file.suggestedFilename()).toBe("bootstack-arch.sh");
  const path = info.outputPath("setup.sh");
  await file.saveAs(path);
  execFileSync("sh", ["-n", path]);
  expect(execFileSync("sh", [path, "--help"], { encoding: "utf8" })).toContain("--dry-run");
  expect(readFileSync(path, "utf8")).toContain("org.mozilla.firefox");
});

test("stacks add up without repeating apps, and undo takes back each step", async ({ page }) => {
  await page.goto("/dashboard");
  await stack(page, "Terminal").click();
  await stack(page, "Full-stack dev").click();
  await expect(toast(page)).toContainText(/\d+ new apps, \d+ you already had/);
  await expect(page.getByLabel("Setup name")).toHaveValue("Terminal + Full-stack dev");
  const both = await summary(page).textContent();

  // Leaving one app out survives adding another stack.
  await pick(page, "tmux");
  await expect(app(page, "tmux")).not.toBeChecked();
  await stack(page, "Gaming").click();
  await expect(app(page, "tmux")).not.toBeChecked();
  await expect(app(page, "steam")).toBeChecked();
  const names = await view(page).getByRole("button", { name: /^Remove / }).evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
  expect(new Set(names).size).toBe(names.length);

  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(summary(page)).toHaveText(both ?? "");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(app(page, "tmux")).not.toBeChecked();

  await stack(page, "Terminal").click();
  await expect(page.getByLabel("Setup name")).toHaveValue("Full-stack dev");
  await expect(app(page, "git")).toBeChecked();
});

test("starts every service that would stay off, or only some of them", async ({ page }) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Arch Linux");
  for (const id of ["docker", "postgresql", "nginx"]) await pick(page, id);
  const advice = page.getByRole("region", { name: "Worth a look" });
  await expect(advice).toContainText("3 services are installed but not started");
  await advice.getByRole("button", { name: "Choose which" }).click();
  await advice.getByRole("button", { name: "Start nginx" }).click();
  await expect(advice).toContainText("2 services are installed but not started");
  await advice.getByRole("button", { name: "Start all 2 at boot" }).click();
  await expect(summary(page)).toHaveText("3 apps, 3 steps for Arch Linux");
  // Access to Docker is as good as root, so it is asked for by name.
  await expect(advice).toContainText("Docker Engine needs root until you join its group");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(summary(page)).toHaveText("3 apps, 1 step for Arch Linux");
});

test("keeps the plan in reach when there is a lot to point out", async ({ page }) => {
  await page.goto("/dashboard#apps=nginx,caddy,docker,ufw,zsh,postgresql&distro=arch");
  const advice = page.getByRole("region", { name: "Worth a look" });
  await expect(advice).toContainText("nginx and Caddy both want port 80");
  await expect(advice).not.toContainText("installed but not started");
  await advice.getByRole("button", { name: "Show 2 more" }).click();
  await expect(advice).toContainText("4 services are installed but not started");
});

test("points out what is missing and fixes it in one click", async ({ page }) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Fedora");
  await pick(page, "zsh");
  const advice = page.getByRole("region", { name: "Worth a look" });
  await expect(advice).toContainText("Zsh is installed, but your terminal still opens the old shell");
  await advice.getByRole("button", { name: "Make Zsh my login shell" }).click();
  await expect(advice).toBeHidden();
  await expect(summary(page)).toHaveText("1 app, 1 step for Fedora");
  await expect(view(page).getByRole("button", { name: "Edit: Make zsh your login shell" })).toBeVisible();
  await expect(await openTab(page, "Script")).toContainText("zsh");

  // Advice that does not apply can be put away, and stays away.
  await page.getByRole("tab", { name: "Plan" }).click();
  await page.getByRole("button", { name: "Remove: Make zsh your login shell" }).click();
  await advice.getByRole("button", { name: /^Hide:/ }).click();
  await expect(advice).toHaveText("Show 1 hidden");
  await page.reload();
  await expect(summary(page)).toHaveText("1 app for Fedora");
  await expect(advice).toHaveText("Show 1 hidden");
  await advice.getByRole("button", { name: "Show 1 hidden" }).click();
  await expect(advice).toContainText("Zsh is installed");
});

test("steps after the packages: dotfiles, services and commands", async ({ page }) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Debian");
  const add = async (kind: string) => {
    await page.getByRole("button", { name: "Add a step" }).click();
    await page.getByRole("menuitem", { name: new RegExp(`^${kind}`) }).click();
  };
  const dialog = page.getByRole("dialog");

  await add("Apply dotfiles");
  await expect(dialog.getByLabel("Repository")).toBeFocused();
  await dialog.getByLabel("Repository").fill("https://user:secret@example.com/dotfiles");
  await dialog.getByRole("button", { name: "Add step" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("Repository").fill("https://github.com/you/dotfiles");
  await dialog.getByLabel("Folders to link").fill("zsh nvim");
  await expect(dialog.getByText("What it runs on Debian")).toBeVisible();
  await dialog.getByRole("button", { name: "Add step" }).click();
  await expect(dialog).toBeHidden();

  await add("Start a service");
  await dialog.getByLabel("Service").fill("docker");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();

  await add("Run a command");
  await dialog.getByLabel("Command").fill("git config --global init.defaultBranch main");
  await dialog.getByLabel("What it does").fill("Default branch");
  await page.keyboard.press("Enter");
  await expect(summary(page)).toContainText("3 steps for Debian");

  await page.getByRole("button", { name: "Edit: Default branch" }).click();
  await dialog.getByLabel("What it does").fill("Name the first branch main");
  await dialog.getByRole("button", { name: "Save step" }).click();
  await expect(page.getByRole("button", { name: "Edit: Name the first branch main" })).toBeVisible();
  const script = await openTab(page, "Script");
  await expect(script).toContainText("https://github.com/you/dotfiles");
  await expect(script).toContainText("git config --global init.defaultBranch main");
});

test("moves a package list from another distro, after showing what becomes of it", async ({ page }) => {
  await page.goto("/dashboard#import");
  const dialog = page.getByRole("dialog", { name: "Import or compare" });
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await dialog.getByRole("textbox").fill(["git 2.55.0-1", "fd 10.3.0-1", "linux 6.19.6.arch1-1", "visual-studio-code-bin 1.111.0-1", "some-aur-thing 1.0-1"].join("\n"));
  await expect(dialog.getByText("Read 5 packages from pacman")).toBeVisible();

  const known = dialog.getByRole("region", { name: "In the catalog", exact: true });
  await expect(known.getByRole("checkbox")).toHaveCount(3);
  await expect(known).toContainText("fd → fd-find");
  await expect(dialog.getByRole("region", { name: "Not in the catalog, not checked on Ubuntu" }).getByRole("checkbox", { name: "some-aur-thing" })).not.toBeChecked();
  await expect(dialog.getByText("System packages, left out")).toBeVisible();

  await known.locator("label", { hasText: "Git" }).first().click();
  await dialog.getByRole("button", { name: "Add 2 items" }).click();
  await expect(dialog).toBeHidden();
  await expect(summary(page)).toHaveText(/^2 apps/);
  await expect(app(page, "vscode")).toBeChecked();
  await expect(app(page, "git")).not.toBeChecked();

  // Comparing the same machine again: nothing is new, and replacing is still possible.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Import or compare" }).click();
  await dialog.getByRole("textbox").fill("sudo apt-get install -y fd-find htop\nsudo snap install code --classic");
  await expect(dialog.getByText("Already in your setup")).toBeVisible();
  await dialog.getByText("Replace it").click();
  await dialog.getByRole("button", { name: "Replace my setup" }).click();
  await expect(app(page, "htop")).toBeChecked();
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(app(page, "htop")).not.toBeChecked();
});

test("offers the names of another distro by keyboard, and refuses only what cannot come", async ({ page }) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Fedora");
  await page.keyboard.press("i");
  const dialog = page.getByRole("dialog", { name: "Import or compare" });
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await page.keyboard.insertText(["git 2.55.0-1", "unzip 6.0-23", "hyprland 0.53-1", "cups 2:2.4-1", "my-tool-bin 1.0-1"].join("\n"));

  const unchecked = dialog.getByRole("region", { name: "Not in the catalog, not checked on Fedora" });
  await expect(unchecked).toContainText("Names from Arch, which may differ on Fedora");
  await expect(dialog.getByText("Read 5 packages from pacman -Q. 2 are not checked on Fedora: choose below what to add")).toBeVisible();
  await expect(unchecked.getByRole("checkbox")).toHaveCount(2);
  await expect(unchecked.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(dialog.getByRole("region", { name: "Kept by name" }).getByRole("checkbox", { name: "unzip" })).toBeChecked();
  const refused = dialog.getByRole("region", { name: "Cannot come along" });
  await expect(refused).toContainText("An AUR package cannot be installed on Fedora");
  await expect(refused).toContainText("my-tool-bin");
  await expect(dialog.getByRole("button", { name: "Add 2 items" })).toBeVisible();

  const reach = async (target: Locator) => {
    for (let step = 0; step < 40; step += 1) {
      if (await target.evaluate((element) => element === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    throw new Error("Tab never got there");
  };
  await reach(unchecked.getByRole("button", { name: "Choose all" }));
  await page.keyboard.press("Enter");
  await expect(unchecked.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await reach(unchecked.getByRole("checkbox", { name: "cups" }));
  await page.keyboard.press("Space");
  await reach(dialog.getByRole("button", { name: "Add 3 items" }));
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(summary(page)).toHaveText("1 app and 2 packages for Fedora");
  expect(JSON.parse(await text(await download(page, exportItem(page, "setup.json"))))).toMatchObject({ custom: [{ manager: "dnf", name: "unzip" }, { manager: "dnf", name: "hyprland" }] });
});

test("JSON, script and repository match what the CLI writes", async ({ page }, info) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Fedora");
  await stack(page, "Gaming").click();
  await page.getByLabel("Package name").fill("cowsay");
  await page.getByRole("button", { name: "Add package" }).click();
  await expect(summary(page)).toContainText("10 apps and 1 package");

  const exported = await download(page, exportItem(page, "setup.json"));
  expect(exported.suggestedFilename()).toBe("setup.json");
  const json = await text(exported);
  expect(JSON.parse(json)).toMatchObject({ version: 1, name: "Gaming", distro: "fedora", stacks: ["gaming"], custom: [{ manager: "dnf", name: "cowsay" }] });
  const file = info.outputPath("setup.json");
  writeFileSync(file, json);
  const script = await text(await download(page, exportItem(page, "bootstack-fedora.sh")));
  expect(script).toBe(cli("generate", file));

  const archive = await download(page, exportItem(page, /^Repository for GitHub/));
  expect(archive.suggestedFilename()).toBe("gaming.zip");
  const { unzipSync, strFromU8 } = createRequire(resolve("packages/core/package.json"))("fflate") as typeof import("../../packages/core/node_modules/fflate");
  const files = unzipSync(await bytes(archive));
  expect(Object.keys(files).sort()).toEqual(["gaming/README.md", "gaming/bootstack-fedora.sh", "gaming/setup.json"]);
  expect(strFromU8(files["gaming/bootstack-fedora.sh"] ?? new Uint8Array())).toBe(script);
  expect(strFromU8(files["gaming/setup.json"] ?? new Uint8Array())).toBe(json);
  expect(strFromU8(files["gaming/README.md"] ?? new Uint8Array())).toContain("# Gaming");

  await exportItem(page, "Clear setup")();
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();
  await page.keyboard.press("i");
  await page.getByRole("dialog").locator('input[type="file"]').setInputFiles(file);
  await page.getByRole("button", { name: "Open this setup" }).click();
  await expect(page.getByLabel("Setup name")).toHaveValue("Gaming");
  await expect(summary(page)).toContainText("10 apps and 1 package");
});

test("a broken import explains the problem and keeps the current setup", async ({ page }) => {
  await page.goto("/dashboard");
  await pick(page, "firefox");
  await page.keyboard.press("i");
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from('{ "version": 1, "apps": [') });
  await expect(dialog.getByText("This setup cannot be opened")).toBeVisible();
  await dialog.getByRole("textbox").fill('{"version":1,"distro":"arch","apps":[{"id":"git","source":"brew"}]}');
  await expect(dialog.getByText("apps[0].source")).toBeVisible();
  await dialog.getByRole("textbox").fill("!!! ???");
  await expect(dialog.getByText("No package names in there")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(summary(page)).toHaveText(/^1 app/);
});

test("a share link opens the same setup in another browser, without the commands", async ({ page, browser, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/dashboard");
  await switchDistro(page, "openSUSE");
  await stack(page, "Sysadmin").click();
  await page.getByRole("button", { name: "Add a step" }).click();
  await page.getByRole("menuitem", { name: /^Run a command/ }).click();
  await page.getByLabel("Command", { exact: true }).fill("echo secret-command");
  await page.keyboard.press("Enter");
  const packages = ((await summary(page).textContent()) ?? "").split(",")[0] ?? "";

  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("The link leaves out a command");
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain("/dashboard#setup=2.");
  expect(link.length).toBeLessThan(160);

  const other = await browser.newContext();
  const visitor = await other.newPage();
  await visitor.goto(link);
  await expect(toast(visitor)).toContainText('Opened "Sysadmin"');
  await expect(distro(visitor)).toHaveAccessibleName(/openSUSE/);
  await expect(summary(visitor)).toHaveText(`${packages} for openSUSE`);
  // The address is cleaned, so later edits and the link cannot contradict each other.
  expect(new URL(visitor.url()).hash).toBe("");
  await visitor.reload();
  await expect(summary(visitor)).toHaveText(`${packages} for openSUSE`);
  await other.close();
  expect(cli("validate", link)).toContain(`${packages}, using 1 stack`);
});

test("links can be written by hand, undone, and do no harm when damaged", async ({ page, baseURL }) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Alpine");
  await pick(page, "firefox");

  await page.goto("/dashboard#stacks=gaming&apps=htop,not-an-app&distro=arch");
  await expect(toast(page)).toContainText('"not-an-app" is not in the catalog');
  await expect(distro(page)).toHaveAccessibleName(/Arch/);
  await expect(app(page, "htop")).toBeChecked();
  await expect(app(page, "steam")).toBeChecked();
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(summary(page)).toHaveText("1 app for Alpine Linux");

  const link = cli("share", "gaming", "--distro", "arch", "--web-url", baseURL ?? "").trim();
  await page.goto(link.slice(0, -20));
  const alert = page.getByRole("alert").filter({ hasText: "could not be opened" });
  await expect(alert).toBeVisible();
  await expect(summary(page)).toHaveText("1 app for Alpine Linux");
  await alert.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toBeHidden();
});

test("search finds apps by what they do, and offers what the catalog lacks", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();
  await page.keyboard.press("/");
  await expect(page.getByLabel("Search apps")).toBeFocused();
  await page.keyboard.type("photoshop");
  await expect(app(page, "gimp")).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Search apps")).toHaveValue("");

  await page.getByRole("button", { name: /^Gaming \d/ }).click();
  await expect(page.locator("label", { has: app(page, "steam") })).toBeInViewport();

  await page.getByLabel("Search apps").fill("not-a-real-app");
  await expect(page.getByText('Nothing in the catalog matches "not-a-real-app"')).toBeVisible();
  await page.getByRole("button", { name: /^Add not-a-real-app as/ }).click();
  await expect(summary(page)).toHaveText(/^1 package/);
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.getByRole("button", { name: "In my setup" }).click();
  await expect(page.getByText("No catalog apps in your setup yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove not-a-real-app" }).first()).toBeVisible();
});

test("an app's details offer every source, and the default order can change", async ({ page }) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Fedora");
  await page.getByLabel("Search apps").fill("vlc");
  await details(page, "vlc").click();
  await page.getByRole("radio", { name: /^Flathub/ }).focus();
  await page.keyboard.press("Space");
  await expect(app(page, "vlc")).toBeChecked();
  await expect(view(page)).toContainText("org.videolan.VLC");
  await page.getByRole("radio", { name: /^Automatic/ }).focus();
  await page.keyboard.press("Space");
  await expect(view(page)).not.toContainText("org.videolan.VLC");

  await page.keyboard.press("Control+k");
  await page.keyboard.type("source order");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Move Flathub up" }).click();
  await page.getByRole("button", { name: "Move Flathub up" }).click();
  await expect(page.getByRole("button", { name: "Move Flathub up" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(view(page)).toContainText("org.videolan.VLC");
});

test("a source has one name, wherever it shows up", async ({ page }) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Fedora");
  for (const id of ["git", "chrome", "nvm"]) await pick(page, id);
  const names = ["Fedora repositories", "Vendor repository", "Official script"];
  await expect(page.getByRole("list", { name: "Where packages come from" }).getByRole("listitem")).toHaveText(names.map((name) => `1 ${name}`));

  await details(page, "git").click();
  await page.getByRole("radio", { name: /^Fedora repositories/ }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("status").filter({ hasText: "Git: Fedora repositories" })).toHaveCount(1);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("source order");
  await page.keyboard.press("Enter");
  const order = page.getByRole("dialog", { name: "Source order" });
  for (const name of names) await expect(order.getByRole("checkbox", { name: new RegExp(`^${name}`) })).toBeChecked();
});

test("tries the packages of another distro under the same name, on request", async ({ page }, info) => {
  const file = info.outputPath("old-laptop.json");
  const custom = [{ manager: "pacman", name: "cowsay" }, { manager: "pacman", name: "figlet" }, { manager: "aur", name: "some-tool" }];
  writeFileSync(file, JSON.stringify({ version: 1, name: "Old laptop", distro: "arch", apps: [{ id: "git" }], custom }));
  await page.goto(new URL(cli("share", file, "--distro", "fedora")).hash.replace("#", "/dashboard#"));
  await expect(page.getByText("3 not available")).toBeVisible();

  const advice = page.getByRole("listitem").filter({ hasText: "2 packages were added for another distro" });
  await expect(advice).toContainText("Names from Arch, which may differ on Fedora");
  await advice.getByRole("button", { name: "Try the same names with dnf" }).click();
  await expect(advice).toBeHidden();
  await expect(view(page)).toContainText("sudo dnf install -y git cowsay figlet");
  await expect(page.getByText("1 not available")).toBeVisible();

  await page.keyboard.press("Control+z");
  await expect(advice).toBeVisible();
});

test("says what a distro cannot install, before and after switching", async ({ page }) => {
  await page.goto("/dashboard");
  await switchDistro(page, "Debian");
  await page.getByLabel("Search apps").fill("terraform");
  await pick(page, "terraform");
  await distro(page).click();
  await expect(page.getByRole("menuitemradio", { name: /^Alpine/ })).toContainText("0 of 1");
  await page.getByRole("menuitemradio", { name: /^Alpine/ }).click();
  await expect(view(page).getByRole("heading", { name: "Not on Alpine Linux" })).toBeVisible();
  await expect(await openTab(page, "Script")).toBeVisible();
  await switchDistro(page, "Debian");
  await expect(await openTab(page, "Plan")).toContainText("terraform");
});

test("packages outside the catalog are validated", async ({ page }) => {
  await page.goto("/dashboard");
  const name = page.getByLabel("Package name");
  await name.fill("$(reboot)");
  await name.press("Enter");
  await expect(page.getByText("Use only letters, numbers")).toBeVisible();
  await page.getByRole("combobox", { name: "Package manager" }).selectOption("flatpak");
  await name.fill("org.example.App");
  await name.press("Enter");
  await expect(summary(page)).toHaveText(/^1 package/);
  await page.getByRole("button", { name: "Remove org.example.App" }).first().click();
  await expect(page.getByText("Nothing chosen yet")).toBeVisible();
});

test("keeps the setup and its name across reloads", async ({ page }) => {
  await page.goto("/dashboard");
  await stack(page, "Minimal").click();
  const before = await summary(page).textContent();
  await page.getByLabel("Setup name").fill("Old laptop");
  await page.reload();
  await expect(page.getByLabel("Setup name")).toHaveValue("Old laptop");
  await expect(summary(page)).toHaveText(before ?? "");
  await stack(page, "Terminal").click();
  await expect(page.getByLabel("Setup name")).toHaveValue("Old laptop");
});

test("shows the logo of an app wherever the plan names it", async ({ page }) => {
  await page.goto("/dashboard#apps=docker,nginx,caddy&distro=arch");
  const plan = page.getByRole("tabpanel");
  const logo = (name: string) => page.locator(`svg use[href="/brand-icons.svg#${name}"]`);
  await expect(plan.getByRole("listitem").filter({ hasText: "Docker Engine" }).filter({ has: logo("docker") }).first()).toBeVisible();
  const advice = page.getByRole("region", { name: "Worth a look" });
  await expect(advice.getByRole("button", { name: "Keep nginx" }).filter({ has: logo("nginx") })).toBeVisible();
  await expect(advice.getByRole("button", { name: "Keep Caddy" }).filter({ has: logo("caddy") })).toBeVisible();
  await advice.getByRole("button", { name: "Keep nginx" }).click();
  await advice.getByRole("button", { name: "Start all 2 at boot" }).click();
  // A step carries the logo of the app whose service it starts.
  await expect(plan.getByRole("listitem").filter({ hasText: "Start nginx now and at boot" }).filter({ has: logo("nginx") }).last()).toBeVisible();
});
