import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Keycap } from "@/components/ui/keycap";

const GROUPS: readonly { title: string; keys: readonly (readonly [string, readonly string[]])[] }[] = [
  {
    title: "Anywhere",
    keys: [
      ["Command palette", ["mod", "K"]],
      ["Search the catalog", ["/"]],
      ["Undo, redo", ["U", "Shift", "U"]],
      ["Import or compare", ["I"]],
      ["Share link", ["S"]],
      ["Copy the script", ["C"]],
      ["Download the script", ["D"]],
      ["Plan, script, JSON, README", ["1", "2", "3", "4"]],
    ],
  },
  {
    title: "In the catalog",
    keys: [
      ["Next, previous app", ["J", "K"]],
      ["Next, previous category", ["]", "["]],
      ["Add or remove", ["Space"]],
      ["Details and sources", ["Enter"]],
    ],
  },
];

export function ShortcutsDialog({ open, onOpenChange, modifier }: { open: boolean; onOpenChange: (open: boolean) => void; modifier: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Keyboard shortcuts">
        <div className="space-y-6">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="mb-1 text-[13px] text-faint">{group.title}</h3>
              <dl>
                {group.keys.map(([label, keys]) => (
                  <div key={label} className="flex h-9 items-center justify-between border-b text-sm last:border-b-0">
                    <dt>{label}</dt>
                    <dd className="flex gap-1">
                      {keys.map((key, index) => (
                        <Keycap key={index} keys={key === "mod" ? modifier : key} />
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
