#!/usr/bin/env node
// Checks every catalog mapping against the real world and records the result in
// packages/core/src/catalog/verification.json, which the test suite enforces.
//
//   node scripts/catalog/verify.mjs [--indexes <dir>]   reuse dumped indexes
//
// Without --indexes it runs dump-indexes.sh first (Docker required).
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = join(root, "packages/core/src/catalog/verification.json");
const flag = process.argv.indexOf("--indexes");
const work = mkdtempSync(join(tmpdir(), "bootstack-verify-"));
const problems = [];
const userAgent = "bootstack-catalog-verify";

async function loadCore() {
  const outfile = join(work, "core.mjs");
  await build({
    entryPoints: [join(root, "packages/core/src/index.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    logLevel: "error",
  });
  return import(pathToFileURL(outfile).href);
}

async function fetchOk(url, headers = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": userAgent, ...headers },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok || response.status === 404 || attempt === 3) return response;
    } catch (error) {
      if (attempt === 3) throw new Error(`${url}: ${error.message}`);
    }
    await new Promise((done) => setTimeout(done, attempt * 700));
  }
}

async function mapLimit(items, limit, task) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (queue.length > 0) await task(queue.shift());
    }),
  );
}

function readIndex(file) {
  const packages = new Map();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const [name, version, repo = ""] = line.split(" ");
    if (name && version) {
      if (!packages.has(name)) packages.set(name, new Set());
      packages.get(name).add(repo);
    }
  }
  return packages;
}

/** Which opt-in repository a package needs, from the repo label in the index. */
function requiredRepo(distro, repos) {
  const list = [...repos];
  if (distro === "rhel") return list.every((repo) => /^(epel|crb)/.test(repo)) ? "epel" : undefined;
  if (distro === "fedora") return list.every((repo) => repo.startsWith("rpmfusion")) ? "rpmfusion" : undefined;
  if (distro === "arch") return list.every((repo) => repo === "multilib") ? "multilib" : undefined;
  if (distro === "debian") return list.every((repo) => /^(contrib|non-free)/.test(repo)) ? "contrib" : undefined;
  return undefined;
}

async function aptPackages(repo, codename) {
  const suite = repo.suite.replace("{codename}", codename);
  const base = repo.uri.replace(/\/$/, "");
  const path = suite.endsWith("/")
    ? `${base}/${suite}Packages`
    : `${base}/dists/${suite}/${repo.components}/binary-amd64/Packages`;
  for (const url of [`${path}.gz`, path]) {
    const response = await fetchOk(url);
    if (!response.ok) continue;
    let body = Buffer.from(await response.arrayBuffer());
    if (body[0] === 0x1f && body[1] === 0x8b) body = gunzipSync(body);
    return new Set([...body.toString("utf8").matchAll(/^Package: (\S+)$/gm)].map((match) => match[1]));
  }
  throw new Error(`no package index at ${path}`);
}

async function main() {
  const core = await loadCore();
  const { CATALOG, DISTRO_LIST, DISTROS, VENDOR_REPOS } = core;
  const record = { verifiedAt: new Date().toISOString().slice(0, 10), releases: {}, native: {}, vendor: {}, flatpak: [], snap: [], aur: [], scripts: [] };

  let indexes = flag > 0 ? resolve(process.argv[flag + 1]) : null;
  if (!indexes) {
    indexes = join(work, "indexes");
    const run = spawnSync("bash", [join(root, "scripts/catalog/dump-indexes.sh"), indexes], { stdio: "inherit" });
    if (run.status !== 0) throw new Error("could not dump every package index");
  }

  for (const distro of DISTRO_LIST) {
    const verified = {};
    for (const release of distro.releases) {
      const file = join(indexes, `${release}.txt`);
      if (!existsSync(file)) throw new Error(`missing index ${file}`);
      const index = readIndex(file);
      record.releases[release] = index.size;
      for (const app of CATALOG) {
        const native = app.native?.[distro.id];
        if (!native) continue;
        for (const name of native.packages) {
          const repos = index.get(name);
          if (!repos) {
            problems.push(`${app.id}: "${name}" does not exist in ${release}`);
            continue;
          }
          const needs = requiredRepo(distro.id, repos);
          // A package may come from base in one release and an extra repo in another,
          // so only the "needs it but does not declare it" direction is an error.
          if (needs && needs !== native.extraRepo) problems.push(`${app.id}: "${name}" needs ${needs} on ${release}`);
          verified[name] = true;
        }
      }
    }
    record.native[distro.id] = Object.keys(verified).sort();
  }

  const codenames = { debian: ["trixie"], ubuntu: ["noble", "resolute"] };
  await mapLimit(CATALOG.filter((app) => app.vendor), 6, async (app) => {
    const repo = VENDOR_REPOS.get(app.vendor.repo);
    if (!repo) return problems.push(`${app.id}: unknown vendor repo ${app.vendor.repo}`);
    for (const id of app.vendor.distros) {
      try {
        if (DISTROS[id].manager === "apt") {
          const apt = repo.apt?.[id];
          if (!apt) throw new Error(`${repo.id} has no apt entry for ${id}`);
          const key = await fetchOk(apt.keyUrl);
          const armored = (await key.text()).includes("BEGIN PGP PUBLIC KEY");
          if (!key.ok || armored !== apt.armored) throw new Error(`key format mismatch at ${apt.keyUrl}`);
          for (const codename of apt.suite.includes("{codename}") ? codenames[id] : [""]) {
            const available = await aptPackages(apt, codename);
            for (const name of app.vendor.packages) {
              if (!available.has(name)) throw new Error(`"${name}" is not in ${apt.uri} ${codename}`);
            }
          }
        } else {
          const rpm = repo.rpm?.[id];
          if (!rpm) throw new Error(`${repo.id} has no rpm entry for ${id}`);
          const key = await fetchOk(rpm.keyUrl);
          if (!key.ok || !(await key.text()).includes("BEGIN PGP PUBLIC KEY")) throw new Error(`bad key ${rpm.keyUrl}`);
        }
        (record.vendor[id] ??= []).push(...app.vendor.packages);
      } catch (error) {
        problems.push(`${app.id} (${id}): ${error.message}`);
      }
    }
  });
  // RPM metadata is easiest to query with dnf itself.
  const rpmChecks = [];
  for (const [id, image] of [["fedora", "fedora:latest"], ["rhel", "almalinux:9"], ["rhel", "almalinux:10"], ["opensuse", "fedora:latest"]]) {
    const args = [];
    const names = new Set();
    for (const app of CATALOG.filter((entry) => entry.vendor?.distros.includes(id))) {
      const rpm = VENDOR_REPOS.get(app.vendor.repo)?.rpm?.[id];
      if (!rpm) continue;
      args.push(`--repofrompath=bs-${app.vendor.repo},${rpm.baseUrl.replaceAll("$basearch", "x86_64")}`, `--repo=bs-${app.vendor.repo}`);
      app.vendor.packages.forEach((name) => names.add(name));
    }
    rpmChecks.push({ id, image, args, names });
  }
  await Promise.all(
    rpmChecks.map(
      ({ id, image, args, names }) =>
        new Promise((done) => {
          execFile(
            "docker",
            ["run", "--rm", image, "dnf", "repoquery", "-q", "--nogpgcheck", ...args, "--qf", "%{name}\n", ...names],
            { maxBuffer: 1 << 26, timeout: 180_000 },
            (error, stdout, stderr) => {
              if (error) problems.push(`rpm vendor check on ${image}: ${stderr.trim().split("\n").at(-1)}`);
              const found = new Set(stdout.split("\n"));
              for (const name of names) if (!found.has(name)) problems.push(`vendor rpm "${name}" missing on ${id} (${image})`);
              done();
            },
          );
        }),
    ),
  );

  await mapLimit(CATALOG.filter((app) => app.flatpak), 12, async (app) => {
    const response = await fetchOk(`https://flathub.org/api/v2/appstream/${app.flatpak}`);
    const body = response.ok ? await response.json() : null;
    if (!body) problems.push(`${app.id}: ${app.flatpak} is not on Flathub`);
    else if (body.is_eol) problems.push(`${app.id}: ${app.flatpak} is end-of-life on Flathub`);
    else record.flatpak.push(app.flatpak);
  });

  await mapLimit(CATALOG.filter((app) => app.snap), 8, async (app) => {
    const response = await fetchOk(`https://api.snapcraft.io/v2/snaps/info/${app.snap.name}?fields=confinement`, { "Snap-Device-Series": "16" });
    const body = response.ok ? await response.json() : null;
    const stable = body?.["channel-map"]?.find((entry) => entry.channel.risk === "stable" && entry.channel.architecture === "amd64");
    if (!stable) return problems.push(`${app.id}: snap ${app.snap.name} has no stable amd64 release`);
    if ((stable.confinement === "classic") !== app.snap.classic) return problems.push(`${app.id}: snap ${app.snap.name} is ${stable.confinement}`);
    record.snap.push(app.snap.name);
  });

  const aur = CATALOG.flatMap((app) => app.aur ?? []);
  const query = [...aur, "yay-bin", "snapd"].map((name) => `arg[]=${encodeURIComponent(name)}`).join("&");
  const found = new Set((await (await fetchOk(`https://aur.archlinux.org/rpc/v5/info?${query}`)).json()).results.map((entry) => entry.Name));
  for (const name of aur) {
    if (found.has(name)) record.aur.push(name);
    else problems.push(`AUR package "${name}" does not exist`);
  }

  await mapLimit(CATALOG.filter((app) => app.script), 8, async (app) => {
    const response = await fetchOk(app.script.url);
    const body = response.ok ? await response.text() : "";
    if (!body.startsWith("#!")) problems.push(`${app.id}: ${app.script.url} did not return a shell script`);
    else record.scripts.push(app.script.url);
  });

  for (const list of [record.flatpak, record.snap, record.aur, record.scripts]) list.sort();
  for (const id of Object.keys(record.vendor)) record.vendor[id] = [...new Set(record.vendor[id])].sort();
  record.vendor = Object.fromEntries(Object.entries(record.vendor).sort());

  if (problems.length > 0) {
    console.error(`${problems.length} problem(s):\n${problems.sort().map((line) => `  - ${line}`).join("\n")}`);
    process.exitCode = 1;
    return;
  }
  writeFileSync(output, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`Verified ${CATALOG.length} apps. Wrote ${output}`);
}

try {
  await main();
} finally {
  rmSync(work, { recursive: true, force: true });
}
