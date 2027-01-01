"use client";

import { Check, Copy, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { copyText } from "@/lib/browser";
import { Button } from "./button";

interface CopyButtonProps extends Omit<ComponentProps<typeof Button>, "onClick" | "value"> {
  /** A function when the text is costly to make: it only runs on click. */
  value: string | (() => string);
  label: string;
  /** Show only the icon; the label is still announced. */
  iconOnly?: boolean;
  /** What it says after a click. */
  copied?: string;
  failed?: string;
}

export function CopyButton({ value, label, iconOnly = false, copied = "Copied", failed = "Could not copy", ...props }: CopyButtonProps) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onClick = async () => {
    setState((await copyText(typeof value === "function" ? value() : value)) ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  };
  const text = state === "copied" ? copied : state === "failed" ? failed : label;
  return (
    <Button onClick={onClick} {...(iconOnly ? { "aria-label": text } : {})} {...props}>
      {state === "copied" ? <Check /> : state === "failed" ? <TriangleAlert /> : <Copy />}
      {iconOnly ? null : <span aria-live="polite">{text}</span>}
    </Button>
  );
}
