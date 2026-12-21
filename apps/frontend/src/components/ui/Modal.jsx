import { useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export default function Modal({ title, onClose, children, className = "max-w-lg", busy = false }) {
  const id = useId();
  const dialog = useRef(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    element.showModal();
    return () => { element.close(); previous?.focus?.(); };
  }, []);
  return createPortal(
    <dialog ref={dialog} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      className={"m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] rounded-xl border border-line bg-surface p-5 text-content backdrop:bg-overlay backdrop:backdrop-blur-sm " + className}>
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 id={id} className="text-lg font-semibold">{title}</h2>
        <button type="button" className="inline-flex size-9 items-center justify-center rounded-md hover:bg-subtle"
          aria-label="Close dialog" disabled={busy} onClick={onClose}><X size={17} aria-hidden="true" /></button>
      </header>
      {children}
    </dialog>,
    document.body,
  );
}
