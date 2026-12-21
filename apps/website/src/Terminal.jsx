import {useEffect,useRef,useState} from 'react'
import {useInView,useReducedMotion} from 'motion/react'
const LINES=['docker compose up --build -d frontend ai-service','docker compose --profile ai exec ollama ollama pull qwen3.5:4b','docker compose --profile ai exec ollama ollama pull llama3.2:3b','docker compose --profile ai exec ollama ollama pull qwen2.5-coder:7b','# then open http://localhost:5173']
const ALL=LINES.join('\n')
export default function Terminal(){const ref=useRef(),seen=useInView(ref,{once:true,amount:.4}),still=useReducedMotion(),[n,set]=useState(0)
  useEffect(()=>{if(!seen)return;if(still){set(ALL.length);return}const i=setInterval(()=>set(v=>Math.min(v+2,ALL.length)),25);return ()=>clearInterval(i)},[seen,still])
  return <div ref={ref} className="overflow-hidden rounded-2xl bg-neutral-950 text-neutral-100 shadow-2xl"><div className="flex gap-2 p-4">{['bg-red-400','bg-amber-400','bg-green-400'].map(c=><i key={c} className={'size-3 rounded-full '+c}/>)}<span className="ml-auto font-mono text-xs text-neutral-400">your server · from the README, after creating .env</span></div>
    <pre className="min-h-56 px-6 pb-6 font-mono text-sm leading-8 whitespace-pre-wrap wrap-anywhere">{ALL.slice(0,n).split('\n').map((l,i)=><div key={i}><span className="text-green-400">{l.startsWith('#')?'':'$ '}</span>{l}</div>)}</pre></div>}
