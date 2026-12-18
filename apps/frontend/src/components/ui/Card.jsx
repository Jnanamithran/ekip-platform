export default function Card({ className = "", children, ...props }) {
  return (
    <div
      className={`min-w-0 rounded-xl border border-line bg-surface ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
