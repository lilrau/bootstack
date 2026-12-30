import type { Coverage, DistroId } from "@bootstack/core";
import { ArrowLeftRight, Link2, Redo2, Search, Undo2 } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Keycap } from "@/components/ui/keycap";
import { setup } from "@/lib/setup-store";
import { DistroMenu } from "./distro-menu";

interface HeaderProps {
  distro: DistroId;
  coverage: readonly Coverage[];
  modifier: string;
  canUndo: boolean;
  canRedo: boolean;
  empty: boolean;
  onPalette: () => void;
  onImport: () => void;
  onShare: () => void;
}

export function Header({ distro, coverage, modifier, canUndo, canRedo, empty, onPalette, onImport, onShare }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 flex h-14 short:static shrink-0 items-center gap-2 border-b bg-page px-4 lg:px-5">
      {/* The landing page has its own font and styles, which nobody needs here. */}
      <Link href="/" prefetch={false} aria-label="BootStack home" className="mr-2 rounded-[4px]">
        <Logo className="[&>span]:hidden sm:[&>span]:inline" />
      </Link>
      <button
        type="button"
        onClick={onPalette}
        className="flex h-9 min-w-9 items-center gap-2 rounded-md border border-edge/60 bg-panel px-2.5 text-sm text-faint transition-colors hover:border-edge hover:text-ink md:mx-auto md:w-80 lg:w-96"
      >
        <Search aria-hidden className="size-4 stroke-[1.75]" />
        <span className="flex-1 text-left max-md:sr-only">Search or run a command</span>
        <span aria-hidden className="hidden gap-1 md:flex">
          <Keycap keys={modifier} />
          <Keycap keys="K" />
        </span>
      </button>
      <div className="ml-auto flex items-center gap-1 md:ml-0">
        <Button variant="ghost" size="icon" aria-label="Undo" disabled={!canUndo} onClick={() => setup.undo()} className="hidden md:inline-flex">
          <Undo2 />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Redo" disabled={!canRedo} onClick={() => setup.redo()} className="hidden md:inline-flex">
          <Redo2 />
        </Button>
        <Button variant="ghost" onClick={onImport} aria-label="Import or compare" className="px-2.5 xl:px-3">
          <ArrowLeftRight />
          <span className="hidden xl:inline">Import or compare</span>
        </Button>
        <Button variant="ghost" onClick={onShare} disabled={empty} aria-label="Share" className="hidden px-2.5 sm:inline-flex xl:px-3">
          <Link2 />
          <span className="hidden xl:inline">Share</span>
        </Button>
        <span className="hidden sm:block">
          <ThemeToggle />
        </span>
        <DistroMenu distro={distro} coverage={coverage} />
      </div>
    </header>
  );
}
