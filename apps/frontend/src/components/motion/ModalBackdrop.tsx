import { motion, useReducedMotion, type HTMLMotionProps } from "motion/react";

export default function ModalBackdrop({
  children,
  onMouseDown,
}: Pick<HTMLMotionProps<"div">, "children" | "onMouseDown">) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      className={`${reducedMotion ? "" : "modal-enter"} fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4 sm:p-6`}
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      onMouseDown={onMouseDown}
    >
      {children}
    </motion.div>
  );
}
