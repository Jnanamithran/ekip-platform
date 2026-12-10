import { motion, useReducedMotion } from "motion/react";

export default function PageTransition({ children, className }) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      className={`relative ${className ?? ""}`}
      initial={reducedMotion ? false : { opacity: 0, top: 8 }}
      animate={{ opacity: 1, top: 0 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}
