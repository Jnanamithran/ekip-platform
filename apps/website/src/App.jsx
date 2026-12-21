import {useEffect,useRef,useState} from 'react'
import {motion,useInView} from 'motion/react'
import {useAutoAnimate} from '@formkit/auto-animate/react'
import How from './How'
import Hero,{Gh} from './Hero'
import Terminal from './Terminal'
import Everything from './Everything'
import {siReact,siVite,siTailwindcss,siNodedotjs,siExpress,siPrisma,siPostgresql,siFastapi,siPython,siQdrant,siOllama,siDocker} from 'simple-icons'
import DemoVideo from './DemoVideo'
import Cards from './Cards'
import {Scatter,Art,Orbit} from './Figures'
import {FileText} from 'lucide-react'
const REPO='https://github.com/Jnanamithran/ekip-platform'
const black='bg-[#111110] px-5 py-2.5 text-sm font-medium text-white'
function Section({id,eyebrow,title,children}){return <section id={id} className="mx-auto max-w-6xl px-5 py-24"><p className="font-mono text-xs uppercase text-[#111110]">{eyebrow}</p><motion.h2 initial={{opacity:0,y:16}} whileInView={{opacity:1,y:0}} viewport={{once:true}} className="mt-3 mb-10 max-w-2xl text-4xl font-semibold tracking-tight">{title}</motion.h2>{children}</section>}
const ROLES=['Intern','Employee','Manager','Admin']
const DOCS=[['Onboarding guide.pdf',0],['Leave policy.pdf',0],['Engineering handbook.docx',1],['Team budget.xlsx',2],['Finance report.pdf',3]]
function Roles(){const [role,set]=useState(0),[list]=useAutoAnimate(),docs=DOCS.filter(d=>d[1]<=role)
  return <div className="rounded-2xl border border-neutral-200 p-5 shadow-sm"><p className="mb-4 font-mono text-xs text-neutral-500">Demo · sample roles and documents</p>
    <div className="flex flex-wrap gap-2">{[3,2,1,0].map(r=><button key={r} aria-pressed={r===role} onClick={()=>set(r)} className="relative rounded-full border border-neutral-200 px-4 py-2 text-sm">{r===role&&<motion.span layoutId="pill" className="absolute inset-0 rounded-full bg-neutral-900"/>}<span className={'relative '+(r===role?'text-white':'')}>{ROLES[r]}</span></button>)}</div>
    <p className="my-4 text-sm" aria-live="polite">{docs.length} of {DOCS.length} sample documents searched</p>
    <ul ref={list} className="space-y-2">{docs.map(([n])=><li key={n} className="flex items-center gap-3 rounded-lg border border-neutral-200 p-3 text-sm"><FileText size={18}/>{n}</li>)}</ul></div>}
const LOGOS=[siReact,siVite,siTailwindcss,siNodedotjs,siExpress,siPrisma,siPostgresql,siFastapi,siPython,siQdrant,siOllama,siDocker]
const BENTO=[['Cited answers','Open the source passage, with highlights on PDF pages.','md:col-span-2'],['Claim verification','Check a statement against documents you can read.',''],['Document comparison','Compare two authorized editions side by side.',''],['Ask your database','Plain-language, read-only queries on connected PostgreSQL sources.','md:col-span-2'],['Saved and shared chats','Shared threads recheck each viewer’s access.',''],['Audit log','An append-only record of activity.',''],['Permission Simulator','Test who can reach a document, without calling a model.',''],['Scanned pages (GPU)','Visual service (ColPali, Qwen2-VL). Needs a GPU.','md:col-span-3']]
const PARTS=[[siReact,'React frontend','#61DAFB'],[siNodedotjs,'Node / Express','#5FA04E'],[siPostgresql,'PostgreSQL','#4169E1'],[siFastapi,'FastAPI AI service','#009688'],[siQdrant,'Qdrant','#DC244C'],[siOllama,'Ollama','#111110']]
function Arch(){const ref=useRef(),seen=useInView(ref),[on,set]=useState(0)
  useEffect(()=>{if(!seen||matchMedia('(prefers-reduced-motion:reduce)').matches)return;const t=setInterval(()=>set(v=>(v+1)%6),1300);return ()=>clearInterval(t)},[seen])
  const box=i=>{const [l,n,c]=PARTS[i],lit=i===on;return <div className="flex flex-col items-center gap-2 rounded-xl border px-5 py-5 text-sm transition-all duration-1000" style={{borderColor:lit?c:'#e5e5e5',background:lit?c+'22':'#fff',boxShadow:lit?`0 0 32px ${c}55`:'none'}}><svg viewBox="0 0 24 24" aria-hidden className="size-9 transition-colors duration-1000" fill={lit?c:'#404040'}><path d={l.path}/></svg>{n}</div>}
  return <div ref={ref} className="dots flex flex-col items-stretch rounded-2xl border border-neutral-200 p-6 md:flex-row md:items-center">{box(0)}<Wire/><div className="space-y-2">{box(1)}{box(2)}</div><Wire/>{box(3)}<Wire/><div className="space-y-2">{box(4)}{box(5)}</div></div>}
const Wire=()=><div aria-hidden className="flow relative mx-auto h-px w-10 flex-1 overflow-hidden bg-neutral-300 max-md:my-3 max-md:rotate-90"/>
export default function App(){return <>
  <header className="sticky top-0 z-50 border-b border-neutral-200 bg-white/95 backdrop-blur"><nav className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5 text-sm"><a href="#" className="mr-auto flex items-center gap-2 text-lg font-bold tracking-tight"><img src="/logo-icon.png" alt="EKIP" className="size-7 object-contain"/><span>EKIP</span></a>{[['Features','features'],['How it works','how'],['Security','security']].map(([n,h])=><a key={h} href={'#'+h} className="hidden text-neutral-700 hover:text-neutral-950 hover:underline sm:block">{n}</a>)}<Gh/></nav></header>
  <main>
    <Hero/>
    <div className="border-y border-neutral-200 py-6"><p className="mb-4 text-center font-mono text-xs text-neutral-500">BUILT WITH</p><div className="fade overflow-hidden"><div className="marquee flex w-max">{[...LOGOS,...LOGOS].map((l,i)=><span key={i} aria-hidden={i>=LOGOS.length} className="mr-12 flex items-center gap-2 text-neutral-500"><svg viewBox="0 0 24 24" className="size-6" fill="#404040"><path d={l.path}/></svg>{l.title}</span>)}</div></div></div>
    <Section eyebrow="Demo" title="See it answer, and refuse"><DemoVideo/></Section>
    <Section eyebrow="The problem" title="The answer is in a file. Which one?"><div className="grid items-center gap-10 md:grid-cols-2"><p className="text-lg text-neutral-600">Policies sit in PDFs, procedures in Word, figures in Excel. EKIP lets you ask one question and open the source behind the answer.</p><Scatter/></div></Section>
    <Section eyebrow="Connectors" title="Bring your sources together"><div className="grid items-center gap-8 md:grid-cols-2"><p className="text-lg text-neutral-600">Connect the tools where files already live, plus local folders. Each connector needs your own credentials.</p><Orbit/></div></Section>
    <Section id="features" eyebrow="Features" title="Built for company documents"><Cards/></Section>
    <Section id="security" eyebrow="Security" title="If you can’t open it, EKIP won’t search it."><p className="mb-8 max-w-xl text-neutral-600">Unauthorized documents are filtered out <b>before</b> retrieval. Permissions are checked again before an answer is released.</p><Roles/></Section>
    <How/>
    <Section eyebrow="Local AI" title="Your server, your models"><Terminal/></Section>
    <Section eyebrow="Architecture" title="How the parts connect"><Arch/></Section>
    <Section eyebrow="More" title="Beyond question answering"><div className="grid gap-4 md:grid-cols-3">{BENTO.map(([h,p,c],i)=><motion.article key={h} whileHover={{y:-4}} className={'rounded-2xl border border-neutral-200 p-6 group '+c}><Art i={i}/><h3 className="font-semibold">{h}</h3><span className="sr-only">{p}</span></motion.article>)}</div></Section>
    <Section id="all" eyebrow="Everything" title="All of EKIP"><Everything/></Section>
    <div className="dots border-t border-neutral-200 px-5 py-24 text-center"><h2 className="mb-8 text-4xl font-semibold tracking-tight">Read the code. Run it yourself.</h2><a href={REPO} className={black}>View on GitHub</a></div>
  </main>
  <footer className="border-t border-neutral-200 bg-neutral-50">
    <div className="mx-auto max-w-6xl px-5 py-12">
      <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-3 sm:col-span-2">
          <a href="#" className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-neutral-900">
            <img src="/logo-icon.png" alt="EKIP" className="size-7 object-contain"/>
            <span>EKIP</span>
          </a>
          <p className="max-w-sm text-sm leading-relaxed text-neutral-600">
            Enterprise Knowledge Intelligence Platform — local-first, role-based document search and question answering with verifiable citations.
          </p>
        </div>
        <div>
          <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-neutral-900">Product</h3>
          <ul className="mt-3 space-y-2 text-sm text-neutral-600">
            <li><a href="#features" className="hover:text-neutral-950 hover:underline">Features</a></li>
            <li><a href="#how" className="hover:text-neutral-950 hover:underline">How it works</a></li>
            <li><a href="#security" className="hover:text-neutral-950 hover:underline">Security</a></li>
            <li><a href="#all" className="hover:text-neutral-950 hover:underline">Everything</a></li>
          </ul>
        </div>
        <div>
          <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-neutral-900">Resources</h3>
          <ul className="mt-3 space-y-2 text-sm text-neutral-600">
            <li><a href={REPO} className="hover:text-neutral-950 hover:underline">GitHub</a></li>
            <li><a href={`${REPO}#documentation`} className="hover:text-neutral-950 hover:underline">Documentation</a></li>
            <li><a href={`${REPO}/blob/main/docs/11_Project_Roadmap.md`} className="hover:text-neutral-950 hover:underline">Roadmap</a></li>
            <li><a href={`${REPO}/blob/main/LICENSE`} className="hover:text-neutral-950 hover:underline">MIT License</a></li>
          </ul>
        </div>
      </div>
      <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-6 text-xs text-neutral-500">
        <p>© {new Date().getFullYear()} EKIP · MIT License</p>
        <p>Local-first · Self-hosted · Open source</p>
      </div>
    </div>
  </footer>
</>}
