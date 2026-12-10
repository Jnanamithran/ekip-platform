import { motion, useReducedMotion } from "motion/react";

export default function StaggerList(props) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.section
      {...props}
      initial={reducedMotion ? false : "enter"}
      animate="visible"
      variants={{ visible: { transition: { staggerChildren: 0.03 } } }}
    />
  );
}

export function StaggerItem(props) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      {...props}
      variants={{
        enter: { opacity: 0, y: reducedMotion ? 0 : 4 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.18, ease: "easeOut" } },
      }}
    />
  );
}
