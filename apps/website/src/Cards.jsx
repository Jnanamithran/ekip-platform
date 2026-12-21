import {useEffect,useRef,useState} from 'react'
import {AnimatePresence,motion,useInView,useReducedMotion} from 'motion/react'
import {Lock,FileText} from 'lucide-react'
function useStep(n,ms){const ref=useRef(),seen=useInView(ref),still=useReducedMotion(),[i,set]=useState(0)
  useEffect(()=>{if(!seen||still)return;const t=setInterval(()=>set(v=>(v+1)%n),ms);return ()=>clearInterval(t)},[seen,still,n,ms]);return [ref,i]}
const MODELS=['qwen3.5:4b','llama3.2:3b','your-ollama-model']
const HW={CPU:'docker compose -f docker-compose.yml -f docker-compose.cpu.yml up --build -d',GPU:'docker compose up --build -d frontend ai-service ai-service-visual'}
const Pick=({items,value,set})=><div className="flex flex-wrap gap-2">{items.map(x=><button key={x} aria-pressed={x===value} onClick={()=>set(x)} className={'relative rounded-full border border-neutral-700 px-4 py-2 font-mono text-xs '+(x===value?'text-black':'text-neutral-300')}>{x===value&&<motion.span layoutId={items[0]} className="absolute inset-0 rounded-full bg-white"/>}<span className="relative">{x}</span></button>)}</div>
function Models(){const [m,setM]=useState(MODELS[0]),[h,setH]=useState('CPU')
  return <article className="flex flex-col gap-6 rounded-3xl bg-neutral-950 p-7 text-white md:row-span-2 dark:ring-1 dark:ring-inset dark:ring-site-line"><div><h3 className="text-2xl font-semibold">Your models, your hardware</h3><p className="mt-2 text-sm text-neutral-400">Change the model in your settings or the Model Registry. Run on CPU or GPU.</p></div>
    <div><p className="mb-2 text-xs text-neutral-400">Answer model</p><Pick items={MODELS} value={m} set={setM}/></div><div><p className="mb-2 text-xs text-neutral-400">Hardware</p><Pick items={['CPU','GPU']} value={h} set={setH}/></div>
    <motion.pre key={m+h} initial={{opacity:0,y:8}} animate={{opacity:1,y:0}} className="mt-auto rounded-xl border border-neutral-800 p-4 font-mono text-xs leading-6 whitespace-pre-wrap wrap-anywhere text-green-400">{`LLM_MODEL=${m}\n$ ${HW[h]}`}</motion.pre>
    <p className="text-xs text-neutral-400">{h==='GPU'?'Adds scanned-page visual search. Needs an NVIDIA GPU with Docker support.':'Text search and answers, without the visual service.'}</p></article>}
const card='rounded-3xl border border-site-line p-7'
function Search(){const [ref,i]=useStep(3,1800)
  return <article ref={ref} className={card}><h3 className="text-xl font-semibold">Meaning and keywords</h3><p className="mt-1 text-sm text-site-muted">Search “time off” and still find “leave policy”.</p>
    <div className="mt-6 text-lg leading-10">{[['Annual ',0],['leave',1],[' policy: interns are entitled to ',0],['12 days',2],[' of paid ',0],['time off',2],['.',0]].map(([t,k],n)=><span key={n} className="rounded px-0.5 transition-colors duration-700" style={{background:k&&(k===i||i===0)?(k===1?'var(--site-highlight-violet)':'var(--site-highlight-orange)'):'transparent'}}>{t}</span>)}</div>
    <p className="mt-4 font-mono text-xs text-site-muted">{['both, fused','by meaning','by keyword'][i]} · sample text</p></article>}
function Access(){const [ref,i]=useStep(2,3000),intern=i===1
  return <article ref={ref} className={card}><h3 className="text-xl font-semibold">Access follows your role</h3><p className="mt-1 text-sm text-site-muted">Filtered before retrieval.</p>
    <div className="mt-6 flex items-center gap-4"><span className="w-20 rounded-full bg-site-solid py-2 text-center text-sm text-site-on-solid">{intern?'Intern':'Admin'}</span>
      <AnimatePresence mode="wait"><motion.div key={i} initial={{rotateX:90}} animate={{rotateX:0}} exit={{rotateX:-90}} className={'flex flex-1 items-center gap-3 rounded-xl border p-4 text-sm '+(intern?'border-dashed border-site-outline text-site-muted':'border-site-ink')}>{intern?<><Lock size={20}/>No authorized results</>:<><FileText size={20}/>Finance report</>}</motion.div></AnimatePresence></div>
    <p className="mt-4 font-mono text-xs text-site-muted">demo, sample data</p></article>}
export default function Cards(){return <div className="grid grid-cols-1 gap-4 md:grid-cols-2"><Models/><Search/><Access/></div>}
