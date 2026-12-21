import {useEffect,useRef,useState} from 'react'
import {AnimatePresence,motion,useInView,useReducedMotion} from 'motion/react'
import {MessageSquare,FileText,GitCompare,ShieldCheck,Play,Pause,Upload,Check,Lock} from 'lucide-react'
const NAV=[['Documents',FileText],['Ask',MessageSquare],['Permission Simulator',ShieldCheck],['Compare',GitCompare]]
const LEN=50 // ticks of 100ms per chapter
const Row=({c,name,children,d})=><motion.div initial={{opacity:0,x:20}} animate={{opacity:1,x:0}} transition={{delay:d}} className="flex items-center gap-3 rounded-lg border border-[#DFDFDA] bg-white p-3"><span className="rounded px-1.5 py-0.5 text-[9px] font-bold text-white" style={{background:c}}>{name.split('.')[1].toUpperCase()}</span><span className="mr-auto">{name}</span>{children}</motion.div>
function Scene({ch,t}){
  if(ch===0)return <><span className="flex items-center gap-2 self-end rounded-lg bg-[#2563EB] px-3 py-1.5 text-white"><Upload size={14}/>Upload</span>
    <Row c="#404040" name="policy.pdf" d={.3}>{t<30?<span className="h-1.5 w-20 rounded bg-[#EAEAE6]"><span className="block h-full rounded bg-[#2563EB]" style={{width:t/30*100+'%'}}/></span>:<span className="flex items-center gap-1 text-[#404040]"><Check size={14}/>Indexed</span>}</Row>
    <Row c="#2563EB" name="handbook.docx" d={.6}/><Row c="#404040" name="budget.xlsx" d={.9}/></>
  if(ch===1)return <><p className="self-end rounded-2xl bg-[#2563EB] px-4 py-2 text-white">{'How many leave days do interns get?'.slice(0,t*3)}</p>
    {t>14&&t<24&&<p className="animate-pulse text-[#5F5F59]">Searching authorized documents…</p>}
    {t>23&&<div className="rounded-2xl border border-[#DFDFDA] bg-white p-3">{'In this sample policy, interns get 12 leave days a year.'.split(' ').slice(0,t-23).join(' ')}{t>34&&<span className="ml-1 rounded-full bg-neutral-50 px-2 py-0.5 text-[#2563EB]">policy.pdf · p.4</span>}</div>}
    {t>38&&<motion.div initial={{y:20,opacity:0}} animate={{y:0,opacity:1}} className="rounded-lg border-l-4 border-[#404040] bg-neutral-50 p-3">Interns are entitled to 12 days of leave per year.</motion.div>}</>
  const pick=t>25
  if(ch===2)return <><div className="flex gap-2">{['Admin','Intern'].map((r,i)=><span key={r} className={'rounded-full px-3 py-1 '+((pick?1:0)===i?'bg-[#111110] text-white':'bg-[#EAEAE6]')}>{r}</span>)}</div>
    {[['#404040','finance.pdf'],['#404040','budget.xlsx'],['#2563EB','onboarding.docx']].map(([c,n],i)=>{const no=pick&&i<2;return <Row key={n} c={c} name={n} d={i*.15}>{no?<span className="flex items-center gap-1 text-[#404040]"><Lock size={14}/>Filtered</span>:<Check size={14} className="text-[#404040]"/>}</Row>})}</>
  return <><b>Compare two editions</b><div className="grid flex-1 grid-cols-2 gap-3">{['Policy v1','Policy v2'].map((v,i)=><div key={v} className="space-y-3 rounded-lg border border-[#DFDFDA] bg-white p-3"><b>{v}</b>{[90,70,0,80].map((w,k)=>k===2?<motion.p key={k} initial={{scale:.8,opacity:0}} animate={{scale:1,opacity:1}} transition={{delay:1}} className={'rounded p-1.5 '+(i?'bg-neutral-100 text-[#404040]':'bg-neutral-100 text-[#404040]')}>{i?'12 leave days':'10 leave days'}</motion.p>:<i key={k} className="block h-2 rounded bg-[#EAEAE6]" style={{width:w+'%'}}/>)}</div>)}</div></>}
export default function AppDemo({video}){
  const ref=useRef(),vid=useRef(),seen=useInView(ref),still=useReducedMotion()
  const [tick,set]=useState(0),[paused,pause]=useState(false),run=seen&&!paused&&!still
  useEffect(()=>{if(video){run?vid.current?.play():vid.current?.pause();return}
    if(!run)return;const i=setInterval(()=>set(v=>(v+1)%(LEN*4)),100);return ()=>clearInterval(i)},[run,video])
  const now=still?LEN*2-1:tick,ch=Math.floor(now/LEN),t=now%LEN
  return <div ref={ref} className="min-w-0"><p className="mb-2 text-right font-mono text-xs text-[#2563EB]">RUNS ON YOUR OWN SERVER</p>
    <div className="overflow-hidden rounded-2xl border border-[#DFDFDA] bg-white shadow-2xl shadow-black/10">
      <div className="flex items-center gap-1.5 border-b border-[#DFDFDA] p-3">{[0,1,2].map(i=><i key={i} className="size-2.5 rounded-full bg-neutral-300"/>)}<span className="ml-auto font-mono text-[10px] text-[#5F5F59]">Demo preview · sample data</span></div>
      {video?<video ref={vid} autoPlay muted loop playsInline poster={video.poster} className="w-full"><source src={video.webm} type="video/webm"/><source src={video.mp4} type="video/mp4"/></video>:
      <div className="flex h-96 text-xs"><aside className="hidden w-44 space-y-1 border-r border-[#DFDFDA] bg-[#F1F1EF] p-3 sm:block"><b className="mb-3 block text-base">EKIP</b>{NAV.map(([n,I],i)=><p key={n} className={'flex items-center gap-2 rounded-lg p-2 '+(i===ch?'bg-white font-semibold text-[#2563EB] shadow-sm':'')}><I size={14}/>{n}</p>)}</aside>
        <AnimatePresence mode="wait"><motion.div key={ch} initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} exit={{opacity:0}} className="flex min-w-0 flex-1 flex-col gap-3 bg-[#F8F8F7] p-4"><Scene ch={ch} t={t}/></motion.div></AnimatePresence></div>}
      {!video&&!still&&<div className="flex items-center gap-3 border-t border-[#DFDFDA] p-3"><button aria-label={paused?'Play demo':'Pause demo'} onClick={()=>pause(!paused)} className="rounded-full bg-[#111110] p-2 text-white">{paused?<Play size={12}/>:<Pause size={12}/>}</button>
        {NAV.map(([n],i)=><button key={n} aria-label={'Show '+n} onClick={()=>set(i*LEN)} className="h-1.5 flex-1 overflow-hidden rounded bg-[#EAEAE6]"><span className="block h-full bg-[#2563EB]" style={{width:(i<ch?100:i>ch?0:t/LEN*100)+'%'}}/></button>)}</div>}
    </div></div>}
