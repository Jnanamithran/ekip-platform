import { motion, useReducedMotion, type HTMLMotionProps } from "motion/react";

export default function FadeIn(props: Pick<HTMLMotionProps<"div">, "children" | "className" | "aria-live">) {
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
