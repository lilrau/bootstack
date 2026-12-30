import { notFound } from "next/navigation";

/** With a root layout per language there is no layout around all pages, so an unknown address needs a page of its own to say so. */
export const dynamic = "force-static";

export default function Missing() {
  notFound();
}
