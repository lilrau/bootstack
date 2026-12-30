"use client";

import { buildShareUrl, LONG_LINK_LENGTH, NODE_VERSION, withoutCommands, type Profile } from "@bootstack/core";
import Link from "next/link";
import { useMemo } from "react";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

function ShareBody({ profile }: { profile: Profile }) {
  const link = useMemo(() => buildShareUrl(profile, window.location.origin), [profile]);
  const command = `node bootstack.mjs apply '${link}'`;
  const { removed } = withoutCommands(profile);
  return (
    <>
      <div className="flex gap-2">
        <Input
          readOnly
          aria-label="Share link"
          className="font-mono text-[12px] sm:text-[12px]"
          value={link}
          onFocus={(event) => event.currentTarget.select()}
        />
        <CopyButton data-autofocus value={link} label="Copy link" />
      </div>
      <p className="mt-2 text-[13px] text-faint">{link.length.toLocaleString("en-US")} characters</p>
      {removed ? (
        <p className="mt-2 text-[13px] text-pretty text-soft">The link leaves out {removed}, so nobody runs code they did not read. The JSON file has everything</p>
      ) : null}
      {link.length > LONG_LINK_LENGTH ? (
        <p className="mt-2 text-sm text-pretty text-danger">
          Some chat apps cut links this long. Exporting the JSON file is safer
        </p>
      ) : null}
      <section className="mt-6 border-t pt-6">
        <h3 className="text-sm font-semibold">Install it from a terminal</h3>
        <p className="mt-1 text-sm text-pretty text-faint">
          The CLI takes the link directly and adapts to the machine it runs on. It is one file for Node.js {NODE_VERSION} or newer:{" "}
          {/* The landing page has its own font and styles, which nobody needs here. */}
          <Link href="/#terminal" prefetch={false} className="text-soft underline decoration-edge underline-offset-4 hover:text-ink">
            how to get it
          </Link>
        </p>
        <div className="mt-3 flex items-start gap-2 rounded-md bg-fill py-1.5 pr-1.5 pl-3">
          <code className="my-1.5 line-clamp-2 min-w-0 flex-1 font-mono text-[11px] leading-5 break-all text-soft">{command}</code>
          <CopyButton variant="ghost" size="icon-sm" value={command} label="Copy apply command" iconOnly />
        </div>
      </section>
    </>
  );
}

export function ShareDialog({ profile, open, onOpenChange }: { profile: Profile; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Share this setup" description="The setup travels inside the link itself and is never sent to a server">
        <ShareBody profile={profile} />
      </DialogContent>
    </Dialog>
  );
}
