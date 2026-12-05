import { useRef, useState } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "./ui/alert-dialog";
import { buttonVariants } from "./ui/button";

/** Editor-only close guard; initialization and automatic field hydration are not edits. */
export function useEditorDraftGuard<T extends object>(draft: T | null) {
  const baseline = useRef(draft);
  const edited = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const pendingClose = useRef<(() => void) | null>(null);
  const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  if (!edited.current) baseline.current = draft;

  const reset = (initial: T | null, current = initial) => {
    baseline.current = initial;
    edited.current = !equal(initial, current);
    setDirty(edited.current);
    setConfirming(false);
    pendingClose.current = null;
  };
  const change = (next: T, hydration = false) => {
    if (hydration && !edited.current) {
      baseline.current = next;
      setDirty(false);
      return;
    }
    if (hydration && baseline.current && draft) {
      const initial = { ...baseline.current };
      for (const key of Object.keys(next) as (keyof T)[]) {
        // Heal untouched defaults, but never erase a user's change to that field.
        if (!equal(draft[key], next[key]) && equal(draft[key], initial[key])) initial[key] = next[key];
      }
      baseline.current = initial;
    } else if (!hydration) {
      edited.current = true;
    }
    setDirty(!equal(baseline.current, next));
  };
  const requestClose = (close: () => void, busy = false) => {
    if (busy || confirming) return;
    if (!dirty) { close(); return; }
    pendingClose.current = close;
    setConfirming(true);
  };
  const confirmation = <AlertDialog open={confirming} onOpenChange={open => {
    setConfirming(open);
    if (!open) pendingClose.current = null;
  }}>
    <AlertDialogContent className="max-w-[calc(100%-2rem)] rounded-lg sm:max-w-sm">
      <AlertDialogHeader>
        <AlertDialogTitle>Discard changes?</AlertDialogTitle>
        <AlertDialogDescription>Your unsaved changes will be lost.</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel className={buttonVariants()}>Keep Editing</AlertDialogCancel>
        <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => {
          const close = pendingClose.current;
          pendingClose.current = null;
          setConfirming(false);
          close?.();
        }}>Discard Changes</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
  return { change, reset, requestClose, confirmation };
}