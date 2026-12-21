import {useState} from 'react'
import {motion} from 'motion/react'
import {MessageSquare,FileText,Plug,Users,Shield,Server} from 'lucide-react'
const TABS=[
['Ask',MessageSquare,'#e11d48','Cited answers|Claim verification|Conflict detection|Follow-up rewriting|Saved and branched chats|Shared conversations|Prompt Library|Team Assistants|Command palette|Answer ratings|Answer history|Natural-language SQL|Auto routing|Compare documents|Spreadsheet Query|Bounded research*|Time-scoped retrieval*'],
['Documents',FileText,'#ea580c','PDF, DOCX, XLSX, TXT|OCR for scanned pages|Table extraction|Editions and Supersedes|Duplicate detection|Department folders|Background indexing|PDF highlights|Visual search (GPU)|Document approval*|Knowledge Health*'],
['Connect',Plug,'#059669','Local folders|GitHub|Google Drive|Jira|Confluence|Notion|Slack|SharePoint|Dropbox|Scheduled sync*|Scoped public API*'],
['Admin',Users,'#7c3aed','Users and departments|Ranked custom roles|Model Registry|Search Settings|Usage analytics|Knowledge Gaps|Evaluation Candidates|RAG Playground|Permission Simulator|Document Access Audit|Onboarding tour'],
['Security',Shield,'#0d9488','Role checks before retrieval|Recheck before release|Two-factor (TOTP)|SSO and SCIM|Login lockout|Rate limiting|Hidden-text removal|Prompt-injection filtering|Append-only audit log|Access requests*|Personal-data masking*'],
['Operations',Server,'#c026d3','Docker Compose|CPU-only option|Database migrations|CI and evaluation harness|Backups*|Offline deployment*']]
export default function Everything(){const [k,set]=useState(0),[,,c,list]=TABS[k]
  return <div><div role="tablist" className="flex flex-wrap gap-2">{TABS.map(([n,I],i)=><button key={n} role="tab" aria-selected={i===k} onClick={()=>set(i)} className={'flex items-center gap-2 rounded-full border px-4 py-2 text-sm '+(i===k?'border-site-solid bg-site-solid text-site-on-solid':'border-site-line')}><I size={16}/>{n}</button>)}</div>
    <ul key={k} className="mt-8 flex min-h-40 flex-wrap content-start gap-3">{list.split('|').map((f,i)=><motion.li key={f} initial={{opacity:0,y:14}} animate={{opacity:1,y:0}} transition={{delay:i*.04}} className="flex items-center gap-2 rounded-full border border-site-line px-4 py-2 text-sm"><i className="size-2 rounded-full" style={{background:c}}/>{f}</motion.li>)}</ul>
    <p className="mt-6 text-xs text-site-muted">* Phase 3 release candidate: target deployment checks are still open.</p></div>}
