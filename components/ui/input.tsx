import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** At least 16px on phones, or iOS zooms in on focus. */
export const inputClasses =
  "w-full min-w-0 rounded-md border border-edge/60 bg-panel px-3 text-base placeholder:text-faint hover:border-edge aria-invalid:border-danger sm:text-sm";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn("h-9", inputClasses, className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn("scrollbar-thin py-2", inputClasses, className)} {...props} />;
}
