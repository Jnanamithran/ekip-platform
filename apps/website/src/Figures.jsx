import {Fragment} from 'react'
import {motion} from 'motion/react'
import {siQdrant,siOllama,siGithub,siJira,siConfluence,siNotion,siDropbox} from 'simple-icons'
import {FileText,CloudOff,Quote} from 'lucide-react'
const view={once:true,amount:.4}
const Draw=({d,delay=0})=><motion.path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" initial={{pathLength:0}} whileInView={{pathLength:1}} viewport={view} transition={{duration:1,delay}}/>
const Doc=({x,y,label,r=0})=><g transform={`translate(${x} ${y}) rotate(${r})`}><path d="M0 0h50l16 16v66H0z" fill="var(--site-surface)" stroke="currentColor"/><path d="M50 0v16h16M10 28h44M10 38h36M10 48h44" fill="none" stroke="var(--site-outline)"/><text x="33" y="72" textAnchor="middle" fontSize="11" className="font-mono">{label}</text></g>
const Svg=({box,label,children})=><svg viewBox={box} role="img" aria-label={label} className="w-full fill-current">{children}</svg>
export function Scatter(){return <Svg box="0 0 420 300" label="PDF, Word and Excel files feeding one question and a cited answer">
  <Doc x={20} y={10} label="PDF" r={-8}/><Doc x={175} y={4} label="DOCX" r={3}/><Doc x={330} y={20} label="XLSX" r={9}/>
  <Draw d="M50 100C60 150 180 130 190 170"/><Draw d="M208 92V170" delay={.2}/><Draw d="M355 112C340 160 240 130 226 170" delay={.4}/>
  <rect x="90" y="170" width="240" height="36" rx="18" fill="var(--site-surface)" stroke="currentColor"/><circle cx="112" cy="187" r="6" fill="none" stroke="currentColor" strokeWidth="2"/><path d="M117 192l6 6" stroke="currentColor" strokeWidth="2"/><text x="132" y="192" fontSize="12">Ask one question</text>
  <Draw d="M210 206v24" delay={1}/><rect x="90" y="230" width="240" height="62" rx="10" fill="var(--site-surface)" stroke="var(--site-outline)"/><path d="M106 248h190M106 260h140" stroke="var(--site-outline)" strokeWidth="4"/><rect x="106" y="270" width="92" height="14" rx="7"/><text x="152" y="280" textAnchor="middle" fontSize="9" fill="var(--site-on-solid)">source · page 4</text></Svg>}
const NODE=[[null,'Your files','#404040'],[siQdrant,'Qdrant','#404040'],[siOllama,'Ollama','#111110'],[null,'Cited answer','#404040']]
export function ServerFigure(){return <div className="rounded-3xl border-2 border-dashed border-[#111110] bg-neutral-50/50 p-6"><p className="mb-6 font-mono text-xs text-[#111110]">YOUR SERVER</p>
  <div className="flex flex-col items-center md:flex-row">{NODE.map(([l,n,c],i)=><Fragment key={n}>{i>0&&<div aria-hidden className="flow relative h-1 w-full max-w-24 flex-1 overflow-hidden bg-neutral-200 max-md:my-6 max-md:rotate-90"/>}
    <motion.div initial={{scale:.6,opacity:0}} whileInView={{scale:1,opacity:1}} viewport={view} transition={{delay:i*.2}} className="flex w-32 flex-col items-center gap-3"><span className="grid size-24 place-items-center rounded-full text-white shadow-lg" style={{background:c}}>{l?<svg viewBox="0 0 24 24" className="size-11 fill-current"><path d={l.path}/></svg>:i?<Quote size={40}/>:<FileText size={40}/>}</span>{n}</motion.div></Fragment>)}</div>
  <p className="mt-8 flex items-center justify-center gap-2 text-sm text-neutral-500"><CloudOff size={20} color="#404040"/>External AI is off unless configured</p></div>}
const RING=[[siGithub,'GitHub'],[null,'Google Drive™','./google-drive.png'],[siJira,'Jira'],[siConfluence,'Confluence'],[siNotion,'Notion'],[null,'Slack'],[null,'SharePoint'],[siDropbox,'Dropbox']]
const spin=r=>({animate:{rotate:r},transition:{duration:30,repeat:Infinity,ease:'linear'}})
const BRAND={Slack:'text-[#4A154B] dark:text-fuchsia-300',SharePoint:'text-[#038387] dark:text-teal-300'}
export function Orbit(){return <div className="relative mx-auto aspect-square w-full max-w-md overflow-clip"><motion.div {...spin(360)} className="absolute inset-0"><div className="absolute inset-[12%] rounded-full border border-dashed border-site-outline"/>
  {RING.map(([icon,name,image],i)=>{
    const angle=i/RING.length*2*Math.PI
    return <div key={name} title={name} style={{left:`${50+38*Math.cos(angle)}%`,top:`${50+38*Math.sin(angle)}%`}} className="absolute size-16 -translate-1/2">
      <motion.div {...spin(-360)} className="grid size-full place-items-center rounded-2xl border border-site-line bg-site-surface shadow-lg">
        {image ? <img src={image} alt={name} width="32" height="32" className="object-contain"/> : icon ?
          <svg viewBox="0 0 24 24" role="img" aria-label={name} className="size-8" fill={icon===siGithub||icon===siNotion?'var(--site-ink)':'#'+icon.hex}><path d={icon.path}/></svg> :
          <span className={'text-[10px] font-bold '+BRAND[name]}>{name}</span>}
      </motion.div>
    </div>
  })}</motion.div>
  <div className="absolute inset-0 m-auto grid size-24 place-items-center rounded-3xl border border-site-line bg-site-surface shadow-xl sm:size-28"><img src="./logo-icon.png" alt="EKIP" width="56" height="56" className="object-contain dark:invert"/></div></div>}
const bars=(x,y,w)=>w.map((v,i)=><rect key={i} x={x} y={y+i*12} width={v} height="5" rx="2" fill="var(--site-outline)"/>)
const page=(x,w=90)=><rect x={x} y="8" width={w} height="74" rx="6" fill="var(--site-surface)" stroke="var(--site-outline)"/>
const ART=[
 <>{page(60,200)}{bars(76,20,[160,130,170,110,150])}<motion.rect x="72" y="41" height="10" fillOpacity=".25" initial={{width:0}} whileInView={{width:176}} viewport={view} transition={{duration:1.2}}/></>,
 <>{page(115)}{bars(127,20,[60,45,55])}<circle cx="197" cy="66" r="18"/><path d="M188 66l6 6 12-12" fill="none" stroke="var(--site-page)" strokeWidth="3"/></>,
 <>{page(60)}{page(170)}{bars(72,20,[60,50,66,40,55])}{bars(182,20,[60,50,66,40,55])}<path d="M68 46h74M178 46h74" stroke="currentColor" strokeWidth="6"/></>,
 <>{[28,50,38,66,56,74].map((h,i)=><motion.rect key={i} x={62+i*34} width="22" rx="3" initial={{y:82,height:0}} whileInView={{y:82-h,height:h}} viewport={view} transition={{delay:i*.1}}/>)}<path d="M50 82h220" stroke="var(--site-outline)"/></>,
 <><rect x="70" y="10" width="120" height="28" rx="14"/><rect x="130" y="48" width="120" height="28" rx="14" fill="var(--site-surface)" stroke="currentColor"/><path d="M86 24h70M146 62h80" stroke="var(--site-outline)" strokeWidth="4"/></>,
 <><path d="M90 8v76" stroke="var(--site-outline)"/>{[16,40,64].map(y=><g key={y}><circle cx="90" cy={y+4} r="6"/>{bars(108,y,[120])}<rect x="236" y={y} width="24" height="8" rx="4"/></g>)}</>,
 <>{[0,1,2].map(r=>[0,1,2,3].map(c=><g key={r+'-'+c}><rect x={96+c*34} y={10+r*26} width="24" height="20" rx="4" fill={c>=r?'currentColor':'var(--site-surface)'} stroke="currentColor"/></g>))}</>,
 <>{page(115)}{bars(127,20,[60,45,66,50,58])}<motion.path d="M100 10h120" stroke="currentColor" strokeWidth="2" animate={{y:[0,70,0]}} transition={{duration:3,repeat:Infinity}}/></>]
const HUE=['rose','amber','emerald','violet','orange','teal','pink','lime'].map((_,i)=>['md:group-hover:text-rose-600 max-md:text-rose-600','md:group-hover:text-amber-500 max-md:text-amber-500','md:group-hover:text-emerald-600 max-md:text-emerald-600','md:group-hover:text-violet-600 max-md:text-violet-600','md:group-hover:text-orange-500 max-md:text-orange-500','md:group-hover:text-teal-600 max-md:text-teal-600','md:group-hover:text-pink-600 max-md:text-pink-600','md:group-hover:text-lime-600 max-md:text-lime-600'][i]+' text-site-ink bg-site-subtle transition-colors duration-500')
export const Art=({i})=><svg viewBox="0 0 320 90" aria-hidden className={'mb-4 w-full max-h-32 rounded-xl fill-current '+HUE[i]}>{ART[i]}</svg>
