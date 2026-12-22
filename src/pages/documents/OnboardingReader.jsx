import { useState } from "react";
import { createPortal } from "react-dom";

const styles = `
.hr-guide-list {display:grid;gap:10px;margin:18px 0;min-width:0}
.hr-guide-list details {border:1px solid var(--chris-border-soft,#c9d8ce);border-radius:12px;overflow-wrap:anywhere}
.hr-guide-list summary {padding:16px;cursor:pointer;font-size:16px;font-weight:700;list-style:none;display:flex;align-items:center;gap:14px}
.hr-guide-list summary::-webkit-details-marker {display:none}
.hr-guide-list summary::after {content:"+";margin-left:auto;font-size:21px}
.hr-guide-list details[open]>summary::after {content:"−"}
.hr-guide-list details[open]>summary {background:#104434;color:#fff;border-radius:11px 11px 0 0}
.hr-guide-list small {font-size:13px;letter-spacing:.04em}
.hr-guide-tools {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px}
.hr-guide-tools button {font:inherit;font-weight:700;background:#104434;color:#fff;padding:9px 14px;border:0;border-radius:7px;cursor:pointer}
.hr-guide-body {font:normal 16px/1.65 system-ui,sans-serif;max-width:78ch;margin:0 auto;padding:8px clamp(12px,3vw,32px) 24px;overflow-wrap:anywhere}
.hr-guide-body h3 {font-size:1.15em;line-height:1.4;margin:1.3em 0 .5em;border-bottom:1px solid #a9bfb6;padding-bottom:.45em;break-after:avoid}
.hr-guide-body p {margin:.65em 0;break-inside:avoid}
.hr-guide-print {display:none}
@media print {
 body:has(>.hr-guide-print)>:not(.hr-guide-print){display:none!important}
 body:has(>.hr-guide-print),html:has(.hr-guide-print){height:auto!important;overflow:visible!important;background:white!important}
 .hr-guide-print {display:block!important;color:#111;background:white}
 .hr-guide-print .hr-guide-body {max-width:none;padding:0;font-size:12pt;line-height:1.4}
 .hr-guide-print h1 {font-size:18pt;break-after:avoid}
}
`;

function Content({item}) {
 return <div className="hr-guide-body">{item.content.split(/\r?\n/).map((line,index)=>
   !line.trim()?null:/^\d+\. /.test(line)?<h3 key={index}>{line}</h3>:<p key={index}>{line}</p>
 )}</div>;
}

export default function OnboardingReader({items}) {
 const [printing,setPrinting]=useState(null);
 const print=item=>{
   setPrinting(item);
   requestAnimationFrame(()=>{
     window.addEventListener("afterprint",()=>setPrinting(null),{once:true});
     window.print();
   });
 };
 return <section className="hr-guide-list" aria-label="Full onboarding documents">
   <style>{styles}</style>
   <div><strong>Working drafts for HR review</strong> · Open a title to read or print the full document. The current handbook and approved employment terms govern.</div>
   {items.map((item,index)=><details key={item.id}>
     <summary><small>{String(index+1).padStart(2,"0")}</small>{item.title}</summary>
     <div className="hr-guide-tools"><small>Zermatt Liquor Limited · HR &amp; Admin</small>
       <button type="button" onClick={()=>print(item)}>Print / Save PDF</button>
     </div>
     <Content item={item}/>
   </details>)}
   {printing&&createPortal(<article className="hr-guide-print">
     <style>{styles}</style>
     <strong>Zermatt Liquor Limited · HR &amp; Admin · Draft for HR review</strong>
     <h1>{printing.title}</h1><Content item={printing}/>
   </article>,document.body)}
 </section>;
}
