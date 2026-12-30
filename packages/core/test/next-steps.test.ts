import { describe, expect, it } from "vitest";
import { analyze, createPlan, createProfile, DISTRO_IDS, findService, nextSteps, SERVICES, type AppSelection, type DistroId, type Profile } from "../src";

const planFor = (distro: DistroId, setup: Partial<Profile>) => createPlan(createProfile({ distro, ...setup }));
const textsOf = (distro: DistroId, setup: Partial<Profile>) => nextSteps(planFor(distro, setup)).map(({ text }) => text);
const app = (id: string, source?: AppSelection["source"]): Partial<Profile> => ({ apps: [source ? { id, source } : { id }] });

describe("known services", () => {
  it("answer to their unit name on any distro, with and without the suffix", () => {
    for (const service of SERVICES) {
      for (const unit of [service.id, ...Object.values(service.units)]) {
        expect(findService(unit)?.id, unit).toBe(service.id);
        if (!unit.includes(".")) expect(findService(`${unit}.service`)?.id, unit).toBe(service.id);
      }
    }
    expect(findService("something-else")).toBeUndefined();
  });

  it("include every name the schema and the documentation use as an example", () => {
    for (const name of ["docker", "ssh", "sshd", "postgresql", "syncthing"]) expect(findService(name), name).toBeDefined();
  });

  it("have nothing left to do once a step starts them, whichever name it uses", () => {
    for (const service of SERVICES) {
      for (const distro of DISTRO_IDS) {
        const unit = service.units[distro];
        if (!unit || (distro === "alpine" && service.scope === "user")) continue;
        for (const name of [service.id, unit]) {
          const profile = createProfile({ distro, ...app(service.app), steps: [{ type: "service", name }] });
          const plan = createPlan(profile);
          const source = plan.items[0]?.resolution?.source;
          if (source !== "native" && source !== "vendor") continue;
          expect(analyze(profile, plan).filter(({ id }) => id.startsWith("service:")), `${name} on ${distro}`).toEqual([]);
          expect(nextSteps(plan).map(({ text }) => text).join("\n"), `${name} on ${distro}`).not.toMatch(/Start it with|Before its first start/);
        }
      }
    }
  });
});

describe("notes", () => {
  it("about a package say nothing where the app comes from elsewhere", () => {
    expect(textsOf("debian", app("firefox")).join()).toContain("Extended Support Release");
    expect(textsOf("debian", app("firefox", "flatpak"))).toEqual([]);
    expect(textsOf("debian", app("wireshark", "flatpak")).join()).not.toContain("dpkg-reconfigure");
    expect(textsOf("ubuntu", app("nodejs", "snap")).join()).not.toContain("npm comes in");
  });

  it("name what enabling a firewall for good takes on each distro", () => {
    expect(textsOf("debian", app("ufw"))[0]).toContain("'sudo ufw enable'.");
    expect(textsOf("arch", app("ufw"))[0]).toContain("'sudo ufw enable && sudo systemctl enable ufw'.");
    expect(textsOf("alpine", app("ufw"))[0]).toContain("'sudo ufw enable && sudo rc-update add ufw'.");
    for (const distro of ["fedora", "rhel", "opensuse"] as const) expect(textsOf(distro, app("ufw"))[0]).toMatch(/^This distro starts firewalld.*'sudo systemctl disable --now firewalld && sudo ufw enable/);
  });
});

describe("the login shell", () => {
  it("is changed with tools the distro has", () => {
    for (const distro of DISTRO_IDS) {
      for (const shell of ["zsh", "fish"]) {
        const text = textsOf(distro, app(shell)).join("\n");
        if (distro === "alpine") expect(text).toContain(`sudo apk add shadow && sudo usermod -s "$(command -v ${shell})" $USER`);
        else expect(text, distro).toContain(`chsh -s "$(command -v ${shell})"`);
      }
    }
    expect(textsOf("alpine", { ...app("zsh"), steps: [{ type: "shell", shell: "zsh" }] }).join()).not.toContain("login shell");
  });
});

describe("the overlay for games", () => {
  const extension = "org.freedesktop.Platform.VulkanLayer.MangoHud";

  it("has to be added once more for launchers from Flathub", () => {
    const texts = textsOf("ubuntu", { stacks: ["gaming"] });
    expect(texts.find((text) => text.includes(extension))).toMatch(/^Games started by Steam, .+ and .+ need the copy from Flathub: flatpak install flathub /);
    expect(texts.some((text) => text.includes("--env=MANGOHUD=1 com.valvesoftware.Steam"))).toBe(true);
  });

  it("is enough on its own next to launchers from the system", () => {
    const only = (...ids: string[]) => textsOf("arch", { apps: ids.map((id) => ({ id })) }).join("\n");
    expect(only("mangohud", "steam", "lutris")).not.toContain(extension);
    const mixed = only("mangohud", "steam", "bottles");
    expect(mixed).toContain("Games started by Bottles need the copy from Flathub");
    expect(mixed).not.toContain("com.valvesoftware.Steam");
  });
});
