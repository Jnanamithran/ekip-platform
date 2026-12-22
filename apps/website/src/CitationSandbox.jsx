import { useState } from 'react'
import { FileText, CheckCircle2 } from 'lucide-react'

const SOURCES = {
  1: {
    id: 1,
    filename: 'Remote_Work_Policy_v2.pdf',
    edition: 'v2 · Current',
    page: 4,
    before: 'Section 3.2 — Home-Office Allowance. Eligible full-time employees may claim ',
    highlight: 'up to $75 per month for high-speed internet and ergonomic equipment',
    after: ' upon submitting receipts in the HR portal before the 25th of each month.',
    superseded: 'Supersedes Remote_Work_Policy_v1.pdf ($50/month cap).',
  },
  2: {
    id: 2,
    filename: 'Employee_Benefits_2026.docx',
    edition: 'v1 · Active',
    page: 12,
    before: 'Reimbursements approved by department managers are ',
    highlight: 'paid out on the final Friday of the following payroll cycle',
    after: ' with no rollover of unused monthly stipends.',
    superseded: null,
  },
}

export default function CitationSandbox() {
  const [active, setActive] = useState(1)
  const src = SOURCES[active]

  const badge = (num) => (
    <button
      type="button"
      onClick={() => setActive(num)}
      aria-pressed={active === num}
      className={`mx-1 inline-flex items-center rounded-md border px-1.5 py-0.5 align-baseline font-mono text-[11px] font-semibold transition-colors ${
        active === num
          ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-950'
          : 'border-neutral-300 bg-neutral-100 text-neutral-700 hover:border-neutral-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200'
      }`}
    >
      [SOURCE {num}]
    </button>
  )

  return (
    <div className="grid gap-4 rounded-2xl border border-site-line bg-site-page p-4 sm:p-6 lg:grid-cols-2">
      {/* Sample AI Answer */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-site-line bg-site-subtle p-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-site-muted">
            Demo · click a citation badge
          </p>
          <p className="mt-3 text-sm font-medium text-site-ink">
            &ldquo;What is the monthly home-office stipend and when is it paid?&rdquo;
          </p>
          <div className="mt-4 space-y-2.5 text-sm leading-relaxed text-site-copy">
            <p>
              Full-time employees receive up to <strong className="text-site-ink">$75 per month</strong> for
              internet and ergonomic equipment, updated in the latest policy edition.
              {badge(1)}
            </p>
            <p>
              Approved claims are reimbursed on the <strong className="text-site-ink">final Friday of the next payroll cycle</strong>,
              with no rollover of unused balance.
              {badge(2)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-site-line pt-3 text-xs text-site-muted">
          <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span>2 citations verified · edition routing active (v2 preferred over v1)</span>
        </div>
      </div>

      {/* Live Source Preview */}
      <div className="flex flex-col rounded-xl border border-site-line bg-site-page p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-site-line pb-3">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="size-4 shrink-0 text-site-muted" aria-hidden="true" />
            <span className="truncate font-mono text-xs font-semibold text-site-ink">{src.filename}</span>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            <span className="rounded border border-site-line bg-site-subtle px-2 py-0.5 text-site-ink">
              {src.edition}
            </span>
            <span className="rounded border border-site-line bg-site-subtle px-2 py-0.5 text-site-muted">
              Page {src.page}
            </span>
          </div>
        </div>

        <p className="mt-4 text-sm leading-7 text-site-copy">
          {src.before}
          <mark className="rounded bg-blue-500/15 px-1 py-0.5 text-site-ink ring-1 ring-blue-500/30 dark:bg-blue-400/20 dark:ring-blue-400/40">
            {src.highlight}
          </mark>
          {src.after}
        </p>

        {src.superseded && (
          <p className="mt-auto border-t border-site-line pt-3 font-mono text-[11px] text-site-muted">
            {src.superseded}
          </p>
        )}
      </div>
    </div>
  )
}
