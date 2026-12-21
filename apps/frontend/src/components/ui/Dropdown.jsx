import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function Dropdown({ anchor, children, onClose, className = "", ...props }) {
  const panel = useRef(null);
  const [position, setPosition] = useState(() => place(anchor));

  useEffect(() => {
    const update = () => setPosition(place(anchor));
    const outside = (event) => {
      if (!anchor?.contains(event.target) && !panel.current?.contains(event.target)) onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      {...props}
      ref={panel}
      className={"fixed z-[90] overflow-auto rounded-lg border border-line bg-surface p-1 shadow-(--menu-shadow) " + className}
      style={position}
    >
      {children}
    </div>,
    anchor?.closest("dialog[open]") || document.body,
  );
}

function place(anchor) {
  const rect = anchor?.getBoundingClientRect();
  if (!rect) return { visibility: "hidden" };
  const width = Math.min(Math.max(176, rect.width), window.innerWidth - 16);
  const below = window.innerHeight - rect.bottom - 10;
  const above = below < 180 && rect.top > below;
  return {
    width, left: Math.min(Math.max(8, rect.left), window.innerWidth - width - 8),
    ...(above ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
    maxHeight: Math.max(48, Math.min(320, above ? rect.top - 10 : below)),
  };
}

export function PopoverMenu({ anchor, label, items, onClose }) {
  const first = useRef(null);
  useEffect(() => { first.current?.focus(); }, []);
  function keyDown(event) {
    const choices = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
    const current = choices.indexOf(document.activeElement);
    const choicesByKey = {
      ArrowDown: choices[(current + 1) % choices.length],
      ArrowUp: choices[(current + choices.length - 1) % choices.length],
      Home: choices[0], End: choices.at(-1),
    };
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      anchor?.focus();
    } else if (choicesByKey[event.key]) {
      event.preventDefault();
      choicesByKey[event.key].focus();
    } else if (event.key === "Tab") {
      onClose();
      anchor?.focus();
    }
  }
  return (
    <Dropdown anchor={anchor} role="menu" aria-label={label} onClose={onClose} onKeyDown={keyDown}>
      {items.map(({ label: text, icon: Icon, run, disabled }, index) => (
        <button key={text} type="button" role="menuitem" ref={index === 0 ? first : null} disabled={disabled}
          onClick={() => { onClose(); anchor?.focus(); run(); }}
          className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-subtle focus-visible:bg-subtle disabled:opacity-50">
          {Icon && <Icon size={15} aria-hidden="true" />} {text}
        </button>
      ))}
    </Dropdown>
  );
}
