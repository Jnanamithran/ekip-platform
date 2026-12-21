export default function Card({ className = "", children, ...props }) {
  return (
    <div
      className={`min-w-0 rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgb(0_0_0/4%)] transition-colors ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
