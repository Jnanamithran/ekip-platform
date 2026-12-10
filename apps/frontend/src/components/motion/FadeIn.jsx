import { motion, useReducedMotion } from "motion/react";

export default function FadeIn(props) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      {...props}
      initial={reducedMotion ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
    />
  );
}
