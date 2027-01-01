"use client";

/** The first stop of the Tab key on every page. It leaves the address alone: Next.js ignores Back to an entry it did not write. */
export function SkipLink({ label }: { label: string }) {
  return (
    <a
      href="#content"
      onClick={(event) => {
        event.preventDefault();
        document.getElementById("content")?.focus({ preventScroll: true });
      }}
      className="absolute top-2 left-4 z-40 flex h-10 items-center rounded-md bg-ink px-4 text-sm font-medium text-page not-focus:sr-only"
    >
      {label}
    </a>
  );
}
