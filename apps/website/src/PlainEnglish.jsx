import { motion } from 'motion/react'
import { BookOpen, HelpCircle, ShieldCheck, Target } from 'lucide-react'

const INTRO = [
  {
    icon: HelpCircle,
    title: 'What is EKIP?',
    body: 'Think of EKIP as a private search-and-answer assistant for a company’s own files. Instead of digging through dozens of PDFs, Word documents, spreadsheets, or databases, you ask a question in everyday English and get a direct answer with a link to the exact page.',
  },
  {
    icon: Target,
    title: 'Why are we building it?',
    body: 'Public AI chatbots send your private data to outside servers, can invent answers, and don’t know who is allowed to see what. EKIP runs on your own server, only searches files you are allowed to open, and says “I don’t know” when the answer isn’t there.',
  },
  {
    icon: ShieldCheck,
    title: 'Who is it for?',
    body: 'Any organization that keeps important knowledge in internal documents — HR policies, engineering handbooks, finance reports, or databases — and wants fast, verifiable answers without risking data leaks.',
  },
]

const GLOSSARY = [
  ['RAG (Retrieval-Augmented Generation)', 'Instead of asking an AI to guess from memory, EKIP first searches your real files, picks the relevant paragraphs, and asks the AI to answer using only those lines.'],
  ['LLM (Large Language Model)', 'The AI program that reads the matching paragraphs and writes a clear answer in plain language. EKIP runs it locally with Ollama so no data leaves your server.'],
  ['Self-hosted / Local-first', 'You install and run EKIP on your own computer or company server. Your files and questions stay with you instead of being sent to a third-party AI company.'],
  ['Permissions / RBAC', 'Short for “Role-Based Access Control.” Each person gets a role (like Intern, Employee, Manager, or Admin). EKIP blocks restricted files before searching, so the AI never even sees them.'],
  ['Citations / Provenance', 'Proof of where an answer came from. Every claim links back to the exact file, page number, or spreadsheet row so you can click and double-check it yourself.'],
  ['Vector Database (Qdrant)', 'A smart index that understands meaning, not just exact words. Searching for “time off” can still find a document that says “annual leave.”'],
  ['Hybrid Search (BM25 + Dense)', 'Combines classic keyword matching (great for codes, names, and exact numbers) with meaning-based search (great for natural questions) to get better results.'],
  ['Reranker', 'A second-pass check that re-orders the top search results so the most genuinely helpful passages reach the AI first.'],
  ['OCR & Visual AI', 'Reads text out of scanned PDFs and photos of pages. When a page is just an image with no selectable text, EKIP’s optional visual model reads it directly.'],
  ['Multi-tenant', 'One installation can keep different departments, teams, or workspaces cleanly separated so people only see what belongs to their space.'],
  ['Read-only SQL', 'Lets you ask plain-language questions about a connected database (like “How many orders last month?”) without ever allowing the AI to edit or delete data.'],
  ['Audit Log', 'A permanent, tamper-resistant history showing who uploaded, viewed, changed, or searched what — useful for security reviews and compliance.'],
]

export default function PlainEnglish() {
  return (
    <section id="plain-english" className="mx-auto max-w-6xl px-5 py-24">
      <p className="font-mono text-xs uppercase text-site-ink">Start here</p>
      <motion.h2
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        className="mt-3 mb-4 max-w-2xl text-4xl font-semibold tracking-tight"
      >
        New to EKIP? Here’s what it is, in plain English.
      </motion.h2>
      <p className="mb-10 max-w-2xl text-base leading-relaxed text-site-copy">
        You don’t need a technical background to understand this page. Below is the short version of what this project does, why it exists, and what each technical word means.
      </p>

      <div className="grid gap-5 md:grid-cols-3">
        {INTRO.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-2xl border border-site-line bg-site-surface p-6">
            <Icon size={20} className="mb-3 text-site-ink" aria-hidden="true" />
            <h3 className="text-lg font-semibold text-site-ink">{title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-site-copy">{body}</p>
          </div>
        ))}
      </div>

      <div className="mt-14 rounded-2xl border border-site-line bg-site-surface p-6 sm:p-8">
        <p className="font-mono text-xs uppercase text-site-muted">A real-life example</p>
        <h3 className="mt-2 text-xl font-semibold tracking-tight text-site-ink">
          “How many remote-work days do I get?”
        </h3>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['1. Upload once', 'An admin uploads the company’s HR handbook, policies, and spreadsheets — or connects Google Drive, Slack, or a database.'],
            ['2. Check who’s asking', 'Before searching anything, EKIP checks your role. If you’re an Intern, it never even opens Finance or Executive files.'],
            ['3. Find the exact lines', 'EKIP searches only the files you’re allowed to read and pulls out the exact sentences that answer your question.'],
            ['4. Answer with proof', 'You get a short, plain-English answer with a clickable source link so you can verify it yourself. If it isn’t in the files, EKIP says so.'],
          ].map(([step, text]) => (
            <li key={step} className="rounded-xl border border-site-line bg-site-page p-4">
              <p className="text-sm font-semibold text-site-ink">{step}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-site-copy">{text}</p>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-14">
        <div className="mb-6 flex items-center gap-2">
          <BookOpen size={18} className="text-site-ink" aria-hidden="true" />
          <h3 className="text-xl font-semibold tracking-tight text-site-ink">
            Plain-English guide to the technical terms
          </h3>
        </div>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {GLOSSARY.map(([term, meaning]) => (
            <div key={term} className="rounded-xl border border-site-line bg-site-surface/60 p-4">
              <dt className="text-sm font-semibold text-site-ink">{term}</dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-site-copy">{meaning}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
