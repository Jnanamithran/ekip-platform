import {useEffect,useRef} from 'react'
import {useInView,useReducedMotion} from 'motion/react'
export default function DemoVideo(){const v=useRef(),seen=useInView(v,{amount:.5}),still=useReducedMotion()
  useEffect(()=>{if(seen&&!still)v.current.play().catch(()=>{});else v.current.pause()},[seen,still])
  return <figure className="overflow-hidden rounded-2xl border border-neutral-200 shadow-2xl shadow-black/10"><video ref={v} muted loop playsInline controls preload="metadata" poster="./poster.jpg" className="aspect-video w-full" aria-label="Demo: a cited answer, then a question the role cannot access"><source src="./demo.webm" type="video/webm"/><source src="./demo.mp4" type="video/mp4"/></video><figcaption className="border-t border-neutral-200 p-3 text-center font-mono text-xs text-neutral-500">Demo preview · sample data · recreation of the Ask screen</figcaption></figure>}
