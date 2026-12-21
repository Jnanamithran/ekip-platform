import {useEffect,useState} from 'react'
import {motion} from 'motion/react'
import {siGithub} from 'simple-icons'
import {Search,Star} from 'lucide-react'
const REPO='Jnanamithran/ekip-platform'
export function Gh(){const [stars,set]=useState(null)
  useEffect(()=>{fetch('https://api.github.com/repos/'+REPO).then(r=>r.ok?r.json():null).then(d=>d&&set(d.stargazers_count)).catch(()=>{})},[])
  return <a href={'https://github.com/'+REPO} aria-label="EKIP on GitHub" className="inline-flex items-center gap-2 rounded-full border border-site-outline bg-site-surface px-3 py-1.5 text-sm hover:border-site-ink"><svg viewBox="0 0 24 24" className="size-4 fill-current"><path d={siGithub.path}/></svg><Star size={14} className="fill-amber-400 text-amber-400"/>{stars??'Star'}</a>}
const QS=['How many leave days do interns get?','What changed in the travel policy?','Which documents can I access?']
export default function Hero(){const [n,set]=useState(0)
  useEffect(()=>{if(matchMedia('(prefers-reduced-motion:reduce)').matches){set(34);return}const i=setInterval(()=>set(v=>v+1),70);return ()=>clearInterval(i)},[])
  const q=QS[Math.floor(n/60)%3]
  return <div className="dots flex min-h-[calc(100svh-4rem)] flex-col items-center justify-center overflow-hidden px-5 py-24 text-center"><h1 className="mx-auto max-w-4xl text-5xl font-semibold tracking-tight md:text-7xl">{'Ask your documents. See the source.'.split(' ').map((w,i)=><motion.span key={i} className="mr-[.25em] inline-block" initial={{opacity:0,y:40,filter:'blur(12px)'}} animate={{opacity:1,y:0,filter:'blur(0px)'}} transition={{delay:i*.12,duration:.6}}>{w}</motion.span>)}</h1>
    <motion.div initial={{opacity:0,scale:.9}} animate={{opacity:1,scale:1}} transition={{delay:.9}}><p className="mt-5 text-lg text-site-copy">Local-first search and answers that follow each person’s role.</p>
    <div className="mx-auto mt-10 flex max-w-xl items-center gap-3 rounded-full border border-site-outline bg-site-surface px-6 py-4 text-left shadow-xl shadow-black/5"><Search size={20}/><span aria-hidden className="truncate">{q.slice(0,n%60)}<span className="animate-pulse">|</span></span></div>
    <div className="mt-8 flex items-center justify-center gap-5"><Gh/><a href="#how" className="text-sm underline">See how it works</a></div></motion.div></div>}
