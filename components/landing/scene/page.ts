import { progressOf, scrollFor, type Step } from "../story/progress";
import type { KeyboardScene } from "./scene";
import type { Frames } from "./tale";

/* What the scene needs to know about the page while it tells the whole story. */

const stepsOf = () => [...document.querySelectorAll<HTMLElement>(".hero, .moment")];
const NEAR = 0.3;
const onPage = (element: HTMLElement): Step => {
  const { top, height } = element.getBoundingClientRect();
  return { top: top + window.scrollY, height };
};

const LEFT = "bootstack:left";

/** For whoever comes back from the builder. */
function leaveAt(top: number, href: string) {
  try {
    sessionStorage.setItem(LEFT, JSON.stringify({ top, href, size: [window.innerWidth, window.innerHeight] }));
  } catch {
    // Then the way back ends where the browser thinks it does.
  }
}

/**
 * Where the page was left, if this is the way back to it. The browser has gone
 * there already, but in the page without its stage, which is much shorter.
 */
function placeLeft(): number | null {
  try {
    const left = JSON.parse(sessionStorage.getItem(LEFT) ?? "null") as { top: number; href: string; size: number[] } | null;
    sessionStorage.removeItem(LEFT);
    if (!left || left.href !== location.href || left.size.join() !== [window.innerWidth, window.innerHeight].join()) return null;
    const most = document.documentElement.scrollHeight - document.documentElement.clientHeight;
    return Math.abs(window.scrollY - Math.min(left.top, most)) < 4 ? left.top : null;
  } catch {
    return null;
  }
}

/** Turns the page into the stage of the story, and tells the scene how far somebody has scrolled. */
export function followPage(scene: KeyboardScene, hero: HTMLElement, onTravel: (progress: number) => void): () => void {
  const page = hero.closest(".story") as HTMLElement;
  // The steps get higher, or lower again. Whoever is reading one stays with it, and so does whoever is past all of them.
  const toggle = (on: boolean) => {
    const reading = stepsOf().findLastIndex((step) => step.getBoundingClientRect().top < window.innerHeight / 2);
    const end = page.getBoundingClientRect().bottom;
    if (on) page.dataset.stage = "";
    else delete page.dataset.stage;
    if (end < window.innerHeight / 2) window.scrollBy({ top: page.getBoundingClientRect().bottom - end, behavior: "instant" });
    else if (reading > 0) stepsOf()[reading]?.scrollIntoView({ behavior: "instant" });
  };
  const back = placeLeft();
  toggle(true);
  if (back !== null) window.scrollTo({ top: back, behavior: "instant" });
  let steps = stepsOf().map(onPage);
  const update = (now = false) => {
    const progress = progressOf(steps, window.scrollY, document.documentElement.clientHeight);
    scene.go(progress, now);
    onTravel(progress);
    // The distros and the index belong to the setup, not to who made this.
    page.toggleAttribute("data-signed", progress > 4.05);
    for (const [index, step] of stepsOf().entries()) {
      if (index === 0) continue;
      const off = progress - index;
      // The words come when the things they are about are almost there, and leave before they go.
      // The penguin comes past the name of the last one, which waits for that.
      step.toggleAttribute("data-now", Math.abs(off) < (step.id === "author" ? NEAR / 3 : NEAR));
      // From here on the last step leaves with the page.
      step.toggleAttribute("data-there", off === 0);
    }
  };
  update(true);
  let seen = document.documentElement.clientHeight;
  const measure = () => {
    const at = progressOf(steps, window.scrollY, seen);
    const past = window.scrollY > (steps.at(-1)?.top ?? 0) + 1;
    steps = stepsOf().map(onPage);
    const now = document.documentElement.clientHeight;
    // Another window makes every step another height, and nobody asked for another step.
    if (now !== seen && !past) window.scrollTo({ top: scrollFor(steps, at, now), behavior: "instant" });
    seen = now;
    update();
  };
  // By the time this page is gone, the address is that of the next one.
  let last = [window.scrollY, location.href] as const;
  const onScroll = () => {
    // The next page scrolls too, and may do so before this one is gone.
    if (!page.isConnected) return;
    last = [window.scrollY, location.href];
    update();
  };
  const leave = () => leaveAt(...last);
  window.addEventListener("pagehide", leave);
  const sizes = new ResizeObserver(measure);
  sizes.observe(page);
  window.addEventListener("scroll", onScroll, { passive: true });

  const how = { pointerenter: "over", pointerleave: "off", pointerdown: "down", pointerup: "over" } as const;
  const links = [...page.querySelectorAll<HTMLElement>(".enter-key, .contact")];
  const cleanups = links.map((link) => {
    const contact = [...page.querySelectorAll(".contact")].indexOf(link);
    const touch = (event: Event) => {
      const state = how[event.type as keyof typeof how];
      if (contact < 0) scene.press(state);
      else scene.pressContact(contact, state);
    };
    // It is painted by the scene, so the browser would not know where to scroll for it.
    const show = () => {
      if (!link.hasAttribute("data-here")) link.closest(".moment")?.scrollIntoView({ behavior: "instant" });
    };
    for (const type of Object.keys(how)) link.addEventListener(type, touch);
    link.addEventListener("focusin", show);
    return () => {
      for (const type of Object.keys(how)) link.removeEventListener(type, touch);
      link.removeEventListener("focusin", show);
      link.removeAttribute("style");
      link.removeAttribute("data-here");
    };
  });
  // The name can be typed, too. Nothing is kept from the page: these keys mean nothing else here.
  const onKeyDown = ({ key, repeat, ctrlKey, metaKey, altKey }: KeyboardEvent) => {
    if (!repeat && !ctrlKey && !metaKey && !altKey && !document.activeElement?.closest("input, textarea, [role=listbox]")) scene.type(key);
  };
  const onKeyUp = () => scene.releaseLetters();
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  return () => {
    sizes.disconnect();
    window.removeEventListener("pagehide", leave);
    if (!page.isConnected) leave();
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    toggle(false);
    page.removeAttribute("data-signed");
    for (const cleanup of cleanups) cleanup();
    for (const step of stepsOf()) for (const name of ["data-now", "data-there"]) step.removeAttribute(name);
  };
}

/** The real links lie exactly over the keys of the scene. */
export function placeLinks(scene: KeyboardScene | null) {
  const place = (link: HTMLElement | null | undefined, spot: ReturnType<KeyboardScene["enterSpot"]> | undefined) => {
    if (!link) return;
    link.toggleAttribute("data-here", !!spot);
    if (spot) Object.assign(link.style, { left: `${spot.x - spot.width / 2}px`, top: `${spot.y - spot.height / 2}px`, width: `${spot.width}px`, height: `${spot.height}px`, rotate: `${spot.angle}deg` });
  };
  place(document.querySelector<HTMLElement>("[data-stage] .enter-key"), scene?.enterSpot());
  const spots = scene?.contactSpots();
  for (const [index, link] of document.querySelectorAll<HTMLElement>("[data-stage] .contact").entries()) place(link, spots?.[index]);
}

/** What the text of every step, the distros and the index leave free of the window. */
export function framesOf(width: number, height: number): Frames {
  const boxOf = (element: Element | null | undefined) => element?.getBoundingClientRect() ?? new DOMRect();
  const gutter = Number.parseFloat(getComputedStyle(document.querySelector(".moment-copy") as HTMLElement).paddingLeft);
  const [index, dock] = [boxOf(document.querySelector(".steps-case")), boxOf(document.querySelector(".dock-case"))];
  const sides = { left: gutter, right: (index.left || width) - 20 };
  const floor = [
    { left: 0, right: width, y: height - 28 },
    // It is always at the lower end of the window, wherever that is on the page.
    { left: dock.left - 16, right: dock.right + 16, y: height - dock.height - 34 },
  ];
  /** The lines of a step, as they stand once it is there. */
  const textsOf = (id: string) => {
    const inner = boxOf(document.querySelector(`#${id} .moment-inner`));
    const copy = document.querySelector(`#${id} .moment-copy`);
    const moved = copy && getComputedStyle(copy).position === "fixed" ? 0 : inner.top;
    return [...(copy?.querySelectorAll("[data-clear]") ?? [])].map((text) => {
      const { left, right, top, bottom } = text.getBoundingClientRect();
      return { left, right, top: top - moved, bottom: bottom - moved };
    });
  };
  const under = (id: string) => ({ ...sides, above: [{ left: 0, right: width, y: 84 }, ...textsOf(id).map(({ left, right, bottom }) => ({ left, right: right + 24, y: bottom + 22 }))], below: floor });
  const press = { ...sides, above: [{ left: 0, right: width, y: 92 }], below: [...floor, ...textsOf("enter").map(({ left, right, top }) => ({ left, right: right + 24, y: top - 20 }))] };
  const text = boxOf(document.querySelector("#author .moment-copy p"));
  // Neither the distros nor the index are there anymore.
  const author = { left: gutter, right: width - gutter, above: under("author").above, below: [{ left: 0, right: width, y: height - 40 }, { left: text.left - 24, right: width, y: height - 40 - text.height - 20 }] };
  return [under("plan"), under("script"), under("ready"), press, author];
}
