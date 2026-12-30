/**
 * Keyboard users should never be sent back to the top of the page. This keeps
 * track of what had focus outside of dialogs and menus, for when one of those
 * closes, or when the focused control disappears with the thing it removed.
 */
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]';
const OVERLAY = '[role="dialog"], [role="menu"]';

interface Place {
  element: HTMLElement;
  /** Lists around it, closest first, and how many controls came before it in each. */
  around: { list: Element; index: number }[];
}

/** The last place outside of any overlay, and the last place of all. */
let outside: Place | null = null;
let last: Place | null = null;

const controlsIn = (list: Element) => [...list.querySelectorAll<HTMLElement>(FOCUSABLE)];
const visible = (control: HTMLElement) => control.getClientRects().length > 0;

function placeOf(element: HTMLElement): Place {
  const around: Place["around"] = [];
  for (let list = element.closest("ul, ol, section, [role=tabpanel], main"); list; list = list.parentElement?.closest("ul, ol, section, [role=tabpanel], main") ?? null) {
    around.push({ list, index: controlsIn(list).indexOf(element) });
  }
  return { element, around };
}

/** Call once per page. Returns a function that stops. */
export function followFocus(): () => void {
  const onFocusIn = ({ target }: FocusEvent) => {
    if (!(target instanceof HTMLElement)) return;
    last = placeOf(target);
    if (!target.closest(OVERLAY)) outside = last;
  };
  document.addEventListener("focusin", onFocusIn);
  return () => document.removeEventListener("focusin", onFocusIn);
}

function goTo(place: Place | null): void {
  if (!place) return;
  if (place.element.isConnected && !place.element.matches(":disabled")) return place.element.focus({ preventScroll: true });
  // The control is gone: what took its position is the closest thing to it.
  for (const { list, index } of place.around) {
    const controls = list.isConnected ? controlsIn(list) : [];
    const next = controls.slice(Math.max(index, 0)).find(visible) ?? controls.findLast(visible);
    if (next) return next.focus({ preventScroll: true });
  }
}

/** Somebody may already have gone elsewhere while an overlay was closing, like to the next dialog. */
function wentElsewhere({ currentTarget: closing }: Event): boolean {
  const focused = document.activeElement;
  return focused !== null && focused !== document.body && !(closing instanceof Node && closing.contains(focused));
}

/** For `onCloseAutoFocus` of an overlay without a trigger of its own. */
export function returnFocus(event: Event): void {
  event.preventDefault();
  if (!wentElsewhere(event)) goTo(outside);
}

/** For `onCloseAutoFocus` of a menu. It goes back to its button, but not away from what opened in the meantime. */
export function keepNewFocus(event: Event): void {
  if (wentElsewhere(event)) event.preventDefault();
}

/** After an edit: focus moves on when the control that had it went away. */
export function recoverFocus(): void {
  const focused = document.activeElement;
  const lost = focused === null || focused === document.body || focused.matches(":disabled");
  if (lost && last && (!last.element.isConnected || last.element.matches(":disabled"))) goTo(last);
}
