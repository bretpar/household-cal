import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { runGuardedMutation } from "@/lib/async-submit";
import { FAMILY_BUNDLE_KEY, useCalendar } from "@/lib/calendar-store";
import { CATEGORY_COLORS, assertCategoryName, canAddCategory, nextSortOrder, type EventCategory } from "@/lib/event-categories";
import { styleForColor, type MemberColor } from "@/lib/family-data";
import { createEventCategory } from "@/lib/settings.functions";
import { cn } from "@/lib/utils";

export function CategoryEditorFields({ name, color, onNameChange, onColorChange, id = "category-name", disabled = false }: {
  name: string;
  color: MemberColor;
  onNameChange: (name: string) => void;
  onColorChange: (color: MemberColor) => void;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={id}>Name</Label>
        <Input id={id} value={name} onChange={(e) => onNameChange(e.target.value)} placeholder="Sports" className="h-11 rounded-xl" disabled={disabled} />
      </div>
      <div className="space-y-2">
        <Label>Color</Label>
        <div className="flex flex-wrap gap-2">
          {CATEGORY_COLORS.map((option) => (
            <Button key={option} type="button" variant="ghost" size="icon" aria-label={option} aria-pressed={color === option} disabled={disabled} onClick={() => onColorChange(option)}
              className={cn("h-9 w-9 rounded-full transition-all", styleForColor(option).dot, color === option ? "ring-2 ring-primary ring-offset-2" : "opacity-70")} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Nested category creation leaves the event editor and its draft mounted. */
export function CreateEventCategoryDialog({ onClose, onCreated, idPrefix }: {
  onClose: () => void;
  onCreated: (category: EventCategory) => void;
  idPrefix: string;
}) {
  const { family, categories, role } = useCalendar();
  const canEdit = !!family && (role === "owner" || role === "editor");
  const queryClient = useQueryClient();
  const create = useServerFn(createEventCategory);
  const [name, setName] = useState("");
  const [color, setColor] = useState<MemberColor>(CATEGORY_COLORS[categories.length % CATEGORY_COLORS.length] ?? "sky");
  const [busy, setBusy] = useState(false);
  const close = () => { if (!busy) onClose(); };
  const save = () => runGuardedMutation({
    busy,
    setBusy,
    perform: async () => {
      if (!canEdit || !family) throw new Error("You do not have permission to create categories.");
      if (!canAddCategory(categories)) throw new Error("The household category limit has been reached.");
      const cleanName = assertCategoryName(name, categories);
      const result = await create({ data: { name: cleanName, color } });
      return { id: result.id, family_id: family.id, name: cleanName, color, sort_order: nextSortOrder(categories) };
    },
    onSuccess: (category) => {
      onCreated(category);
      void queryClient.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY });
      toast.success("Category added");
      onClose();
    },
    onError: toast.error,
    errorFallback: "Could not save the category.",
  });

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="rounded-3xl sm:max-w-md" mobileViewportSafe onEditorClose={close}
        onEscapeKeyDown={(event) => { event.preventDefault(); event.stopPropagation(); close(); }}>
        <DialogHeader><DialogTitle>Create category</DialogTitle></DialogHeader>
        <div className="min-h-0 overflow-y-auto">
          <CategoryEditorFields name={name} color={color} onNameChange={setName} onColorChange={setColor} id={`${idPrefix}-category-name`} disabled={busy} />
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" className="h-11 rounded-full" onClick={close} disabled={busy}>Cancel</Button>
          <Button type="button" className="h-11 rounded-full px-6 font-bold" onClick={() => void save()} disabled={busy || !canEdit || !canAddCategory(categories)}>{busy ? "Saving…" : "Create category"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}