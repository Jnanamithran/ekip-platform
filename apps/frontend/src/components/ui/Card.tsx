import type { ComponentPropsWithRef } from "react";

export default function Card({ className = "", children, ...props }: ComponentPropsWithRef<"div">) {
  return (
    <div
      className={`min-w-0 rounded-lg border border-line bg-surface ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
