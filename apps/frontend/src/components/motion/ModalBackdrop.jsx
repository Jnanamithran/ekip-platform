import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "motion/react";

export default function ModalBackdrop({ children, onMouseDown, onClose, drawer = false, label }) {
  const reducedMotion = useReducedMotion();
  const ref = useRef(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog.showModal();
    return () => { dialog.close(); opener?.focus?.(); };
  }, []);

  function cancel(event) {
    event.preventDefault();
    if (onClose) onClose();
    else onMouseDown?.(event);
  }

  return createPortal(
    <motion.dialog ref={ref} aria-label={label}
      className={"fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-transparent text-content open:flex backdrop:bg-overlay backdrop:backdrop-blur-sm " +
        (drawer === "left" ? "justify-start" : drawer ? "justify-end" : "items-center justify-center p-4 sm:p-6")}
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      onCancel={cancel}
      onMouseDown={onMouseDown || (onClose ? (event) => { if (event.target === event.currentTarget) onClose(); } : undefined)}
    >
      {children}
    </motion.dialog>,
    document.body,
  );
}
