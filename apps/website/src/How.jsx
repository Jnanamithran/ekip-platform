import {useRef} from 'react'
import {motion,useScroll} from 'motion/react'
import {Lock,Check} from 'lucide-react'
const fadeIn=(delay=0)=>({initial:{opacity:0},whileInView:{opacity:1},viewport:{once:true,amount:.8},transition:{delay}})
const P=({children,d,c=''})=><motion.div {...fadeIn(d)} className={'flex items-center gap-2 rounded-lg border border-site-line bg-site-surface px-3 py-2 '+c}>{children}</motion.div>
const Pdf=()=><b className="rounded bg-red-600 px-1.5 text-[10px] text-white">PDF</b>
const STEPS=[
['Upload','Choose a file and who can read it.',<><P><Pdf/>policy.pdf<span className="ml-auto text-site-muted">Everyone</span></P><motion.div className="h-1.5 origin-left rounded bg-site-solid" initial={{scaleX:0}} whileInView={{scaleX:1}} transition={{duration:1.4}}/></>],
['Extract','Text and tables come out.',<><P d={.1}>“Interns are entitled to 12 days…”</P><motion.div {...fadeIn(.4)} className="grid grid-cols-3 gap-px bg-site-outline p-px text-center">{['Role','Days','Type','Intern','12','Paid'].map(x=><span key={x} className="bg-site-surface p-1">{x}</span>)}</motion.div></>],
['Chunk','Split along headings.',['1. Leave','2. Travel','3. Expenses'].map((x,i)=><P key={x} d={i*.25} c="border-dashed !border-site-outline">{x}</P>)],
['Embed','Each chunk becomes a vector.',<><P>1. Leave</P><motion.p {...fadeIn(.5)} className="rounded-lg bg-neutral-950 p-3 font-mono text-green-400">[0.021, -0.114, 0.087, … ]</motion.p><p className="font-mono text-xs text-site-muted">384 numbers · bge-small-en-v1.5</p></>],
['RBAC filter','What you cannot read is removed.',[['leave.pdf',1],['salaries.xlsx',0],['handbook.docx',1]].map(([n,ok],i)=><P key={n} d={i*.2} c={ok?'':'line-through opacity-50'}>{n}<span className="ml-auto">{ok?<Check size={16} className="text-green-600 dark:text-green-400"/>:<Lock size={16} className="text-red-600 dark:text-red-400"/>}</span></P>)],
['Hybrid retrieval','Meaning and keywords, fused with RRF.',<div className="grid grid-cols-2 gap-2">{['Dense','BM25'].map((n,s)=><motion.div key={n} {...fadeIn(.2)} className="space-y-2 text-center"><b>{n}</b><p className="rounded border border-site-line p-2">Leave</p><p className="rounded border border-site-line p-2">{s?'Holidays':'Benefits'}</p></motion.div>)}</div>],
['Rerank','The best passage moves to the top.',<motion.ol {...fadeIn(.3)} className="list-inside list-decimal space-y-2">{['Leave','Holidays','Benefits'].map((passage,i)=><li key={passage} className={'rounded-lg border px-3 py-2 '+(i?'border-site-line':'border-site-ink bg-site-highlight')}>{passage}</li>)}</motion.ol>],
['Generate','A local model writes the answer.',<motion.p {...fadeIn()} className="text-xl">Interns get 12 leave days a year.</motion.p>],
['Cite','Open the exact file and page.',<><p className="text-lg">Interns get 12 leave days a year.</p><motion.span {...fadeIn(.3)} className="self-start rounded-full bg-site-solid px-3 py-1.5 font-mono text-xs text-site-on-solid">policy.pdf · page 4</motion.span><P d={.6} c="!bg-site-highlight">Interns are entitled to 12 days of leave.</P></>]]
export default function How(){const ref=useRef(),{scrollYProgress}=useScroll({target:ref,offset:['start center','end center']})
  return <section id="how" className="mx-auto max-w-5xl overflow-hidden px-5 py-24"><p className="font-mono text-xs text-site-muted">HOW IT WORKS</p><h2 className="mt-3 text-4xl font-semibold tracking-tight">Follow one file to one answer</h2>
    <div ref={ref} className="relative mt-14"><div className="absolute inset-y-0 left-4 w-px bg-site-line md:left-1/2"/><motion.div className="absolute inset-y-0 left-4 w-0.5 origin-top bg-site-solid md:left-1/2" style={{scaleY:scrollYProgress}}/>
      {STEPS.map(([n,t,art],i)=><div key={n}>{(i===0||i===4)&&<p className="relative mx-auto mb-10 w-fit rounded-full bg-site-solid px-5 py-2 text-sm text-site-on-solid max-md:ml-0">{i?'When you ask':'When you upload'}</p>}
        <div className="relative mb-16 grid items-center gap-4 pl-12 md:grid-cols-2 md:gap-24 md:pl-0"><span className="absolute top-1/2 left-0 grid size-8 -translate-y-1/2 place-items-center rounded-full border-2 border-site-ink bg-site-surface text-sm md:left-1/2 md:-translate-x-1/2">{i+1}</span>
          <motion.div {...fadeIn()} className={i%2?'md:order-2':'md:text-right'}><h3 className="text-2xl font-semibold">{n}</h3><p className="mt-1 text-site-copy">{t}</p></motion.div>
          <div className="flex min-h-40 flex-col justify-center gap-2 rounded-2xl bg-site-subtle p-6 text-sm shadow-sm">{art}</div></div></div>)}</div></section>}
