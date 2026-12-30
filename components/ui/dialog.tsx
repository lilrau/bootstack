"use client";

import * as Primitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { returnFocus } from "@/lib/focus";
import { cn } from "@/lib/utils";
import { Button } from "./button";

export const Dialog = Primitive.Root;
export const DialogClose = Primitive.Close;

interface DialogContentProps extends Omit<ComponentProps<typeof Primitive.Content>, "title"> {
  title: string;
  description?: ReactNode;
  /** Stays in place under the scrolling content. */
  footer?: ReactNode;
}

/**
 * Starts on what is marked with `data-autofocus`, the first field of a form or the dialog itself,
 * instead of on whatever comes first, which is always the close button.
 */
function focusStart(event: Event) {
  const content = event.currentTarget;
  if (!(content instanceof HTMLElement) || content.contains(document.activeElement)) return;
  event.preventDefault();
  (content.querySelector<HTMLElement>("[data-autofocus], form input, form select") ?? content).focus();
}

function Overlay() {
  return (
    <Primitive.Overlay className="fixed inset-0 z-50 bg-overlay duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
  );
}

const surface =
  "outline-none fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-xl border border-edge/50 bg-panel shadow-xl duration-150 ease-out sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:-translate-x-1/2 sm:rounded-xl data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-2";

export function DialogContent({ title, description, footer, className, children, ...props }: DialogContentProps) {
  return (
    <Primitive.Portal>
      <Overlay />
      <Primitive.Content
        className={cn(surface, "sm:top-1/2 sm:max-h-[86dvh] sm:w-[560px] sm:-translate-y-1/2", className)}
        onOpenAutoFocus={focusStart}
        onCloseAutoFocus={returnFocus}
        {...(description ? {} : { "aria-describedby": undefined })}
        {...props}
      >
        <header className="flex shrink-0 items-start gap-4 px-6 pt-5 pb-3">
          <div className="min-w-0 flex-1">
            <Primitive.Title className="text-lg font-semibold">{title}</Primitive.Title>
            {description ? <Primitive.Description className="mt-1 text-sm text-pretty text-faint">{description}</Primitive.Description> : null}
          </div>
          <Primitive.Close asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Close" className="-mr-2">
              <X />
            </Button>
          </Primitive.Close>
        </header>
        <div className="scrollbar-thin relative min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-6">{children}</div>
        {footer ? <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t px-6 py-4">{footer}</footer> : null}
      </Primitive.Content>
    </Primitive.Portal>
  );
}

/** Without a header or padding, near the top of the screen: the command palette. */
export function PaletteContent({ title, children, ...props }: Omit<ComponentProps<typeof Primitive.Content>, "title"> & { title: string }) {
  return (
    <Primitive.Portal>
      <Overlay />
      <Primitive.Content aria-describedby={undefined} onCloseAutoFocus={returnFocus} className={cn(surface, "overflow-hidden sm:top-[14dvh] sm:max-h-[68dvh] sm:w-[640px]")} {...props}>
        <Primitive.Title className="sr-only">{title}</Primitive.Title>
        {children}
      </Primitive.Content>
    </Primitive.Portal>
  );
}

/** A full-height sheet, used for the setup on small screens. */
export function SheetContent({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Primitive.Portal>
      <Overlay />
      <Primitive.Content
        aria-describedby={undefined}
        onOpenAutoFocus={focusStart}
        onCloseAutoFocus={returnFocus}
        className="fixed inset-x-0 top-6 bottom-0 z-50 flex flex-col overflow-hidden rounded-t-xl border-t border-edge/50 bg-panel outline-none duration-200 ease-out data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom-8 data-[state=open]:fade-in-0 sm:left-auto sm:w-[480px] sm:rounded-tr-none sm:border-l"
      >
        <Primitive.Title className="sr-only">{title}</Primitive.Title>
        {children}
      </Primitive.Content>
    </Primitive.Portal>
  );
}
