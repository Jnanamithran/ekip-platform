import {useEffect,useRef,useState} from 'react'
import gsap from 'gsap'
import {ScrollTrigger} from 'gsap/ScrollTrigger'
import {STEP_ICONS} from './Figures'
gsap.registerPlugin(ScrollTrigger)
const STEPS=[['Upload','Add a file and choose who can read it.'],['Extract','Pull out text and tables.'],['Chunk','Split along headings.'],['Embed','Turn chunks into vectors.'],['RBAC filter','Keep only what you may read.'],['Retrieve','Meaning and keywords: dense, BM25, RRF.'],['Rerank','Best passages first.'],['Generate','Write the answer.'],['Cite','Link to the file and page.']]
const COL=i=>i<4?'#2563EB':i===4?'#404040':i<7?'#404040':'#404040'
const XY=i=>i<5?[100+i*200,80]:[800-(i-5)*200,270]
export default function Journey(){const root=useRef(),[at,set]=useState(0)
  useEffect(()=>{const mm=gsap.matchMedia();mm.add('(min-width:768px) and (min-height:640px) and (prefers-reduced-motion:no-preference)',()=>{ScrollTrigger.create({trigger:root.current,start:'top top',end:'+=1800',pin:true,onUpdate:s=>set(Math.min(8,Math.floor(s.progress*9)))});return ()=>set(0)});return ()=>mm.revert()},[])
  const [x,y]=XY(at)
  return <div id="how" ref={root} className="flex min-h-screen items-center bg-[#F8F8F7]"><div className="mx-auto w-full max-w-6xl px-5 py-20"><p className="font-mono text-xs text-[#2563EB]">HOW IT WORKS</p><h2 className="mt-3 text-4xl font-semibold tracking-tight">From upload to cited answer</h2>
    <svg viewBox="0 0 1000 360" className="mt-10 hidden w-full md:block" role="img" aria-label={STEPS.map(s=>s[0]).join(', then ')}>
      <path d="M100 80H900C1010 80 1010 270 900 270H200" fill="none" stroke="#DFDFDA" strokeWidth="10" strokeLinecap="round"/>
      {STEPS.map(([n],i)=>{const [a,b]=XY(i),I=STEP_ICONS[i],on=i<=at;return <g key={n}><circle cx={a} cy={b} r="38" fill={on?COL(i):'#fff'} stroke={COL(i)} strokeWidth="3"/><I x={a-16} y={b-16} width={32} height={32} color={on?'#fff':COL(i)}/><text x={a} y={b+66} textAnchor="middle" fontSize="18" fontWeight={i===at?700:400}>{n}</text></g>})}
      <circle r="50" fill="none" stroke={COL(at)} strokeWidth="2" strokeDasharray="6 8" style={{transform:`translate(${x}px,${y}px)`,transition:'transform .4s'}}/></svg>
    <p className="mt-6 hidden text-center text-xl md:block" style={{color:COL(at)}}>{STEPS[at][1]}</p>
    <ol className="mt-8 space-y-4 md:hidden">{STEPS.map(([n],i)=>{const I=STEP_ICONS[i];return <li key={n} className="flex items-center gap-4"><span className="rounded-full p-3 text-white" style={{background:COL(i)}}><I size={18}/></span>{n}</li>})}</ol></div></div>}
