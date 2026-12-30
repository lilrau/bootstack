import { addApp, addStack, createPlan, createProfile, removeApp, retarget, setAppSource, type Profile } from "@bootstack/core";
import { describe, expect, it } from "vitest";
import { keepItems } from "../../lib/use-setup";

const before = addApp(addStack(createProfile({ distro: "arch" }), "terminal"), "firefox");
/** The plan after an edit, and which of its items are not the ones from before. */
function edited(after: Profile) {
  const old = createPlan(before);
  const plan = keepItems(old, createPlan(after));
  return { plan, replaced: plan.items.filter((item) => !old.items.includes(item)).map((item) => item.id) };
}

describe("keepItems", () => {
  it("keeps every item that an edit does not touch", () => {
    expect(edited({ ...before, name: "Laptop" }).replaced).toEqual([]);
    expect(edited(addApp(before, "vlc")).replaced).toEqual(["vlc"]);
    expect(edited(removeApp(before, "firefox")).replaced).toEqual([]);
  });

  it("replaces an item whose source or stacks changed", () => {
    expect(edited(setAppSource(before, "firefox", "flatpak")).replaced).toEqual(["firefox"]);
    // The AI stack brings jq too, and the terminal's own apps stay as they were.
    const { replaced } = edited(addStack(before, "ai"));
    expect(replaced).toContain("jq");
    expect(replaced).not.toContain("btop");
  });

  it("never changes what the new plan says", () => {
    for (const after of [addStack(before, "ai"), setAppSource(before, "firefox", "flatpak"), retarget(before, "fedora"), createProfile({ distro: "alpine" })]) {
      expect(edited(after).plan).toEqual(createPlan(after));
    }
  });
});
