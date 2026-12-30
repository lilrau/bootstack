"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="content" tabIndex={-1} className="mx-auto flex min-h-dvh max-w-xl flex-col items-start justify-center px-6 outline-none">
      <h1 className="font-display text-3xl leading-tight">Something broke on this page</h1>
      <p className="mt-3 leading-7 text-pretty text-soft">Your setup is still saved in this browser. Try again, and if it keeps happening, report it with the text below.</p>
      <code className="mt-5 w-full rounded-md bg-fill px-4 py-3 font-mono text-[11px] leading-5 break-words text-soft">{error.message || error.digest || "Unknown error"}</code>
      <Button onClick={reset} className="mt-6">
        Try again
      </Button>
    </main>
  );
}
