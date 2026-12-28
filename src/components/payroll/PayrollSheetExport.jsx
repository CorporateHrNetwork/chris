import {useEffect,useState} from 'react';
import {apiRequest,apiDownload,saveDownloadedBlob} from '../../services/api';

export default function PayrollSheetExport({runId, accountantScope}) {
  const [open,setOpen]=useState(false);
  const [catalog,setCatalog]=useState(null);
  const [selected,setSelected]=useState([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const scoped=accountantScope!==undefined;
  const base=scoped?`/api/payroll/accountant/runs/${runId}`:`/api/payroll/runs/${runId}`;
  useEffect(()=>{
    let active=true;
    setCatalog(null);setSelected([]);setError('');
    if(open&&runId){
      const query=scoped?'?'+new URLSearchParams({scope:accountantScope}):'';
      apiRequest(`${base}/${scoped?'export-sheets':'report-sheets'}${query}`)
        .then(r=>{if(active){setCatalog(r.data);setSelected(r.data.sheets);}})
        .catch(e=>{if(active)setError(e.message||'Unable to load report sheets.');});
    }
    return()=>{active=false;};
  },[base,open,runId,scoped,accountantScope]);
  const sheets=catalog?.sheets||[];
  const dependencies=catalog?.dependencies||{};
  const required=new Set(selected.flatMap(name=>dependencies[name]||[]));
  function toggle(name,checked){
    setSelected(current=>{
      if(!checked)return current.filter(x=>x!==name);
      return [...new Set([...current,name,...(dependencies[name]||[])])];
    });
  }
  async function download(){
    if(!selected.length||!catalog)return;
    setBusy(true);setError('');
    try{
      const query=new URLSearchParams({sheets:JSON.stringify(selected),schema:JSON.stringify(sheets)});
      if(scoped)query.set('scope',accountantScope);
      saveDownloadedBlob(await apiDownload(`${base}/${scoped?'export.xlsx':'report-export.xlsx'}?${query}`));
    }catch(e){setError(e.message||'Unable to download selected sheets.');}
    finally{setBusy(false);}
  }
  if(!runId)return null;
  return <details onToggle={e=>setOpen(e.currentTarget.open)} style={{margin:'12px 0',padding:12,border:'1px solid #806b23',borderRadius:8,whiteSpace:'normal'}}>
    <summary style={{cursor:'pointer',fontWeight:700}}>Choose report sheets</summary>
    <p>Select the worksheets to include in your Excel download. This is a reporting copy, not an approval or payout pack.</p>
    {error&&<p role="alert" style={{color:'#FFB4A8'}}>{error}</p>}
    {!catalog&&!error&&open&&<p role="status">Loading available report sheets…</p>}
    {catalog&&<>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        <button type="button" disabled={busy||!sheets.length} onClick={()=>setSelected([...sheets])}>Select all</button>
        <button type="button" disabled={busy||!selected.length} onClick={()=>setSelected([])}>Clear selection</button>
        <span aria-live="polite">{selected.length} of {sheets.length} selected</span>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 220px),1fr))',gap:10,margin:'12px 0'}}>
        {sheets.map(name=><label key={name} style={{display:'flex',alignItems:'flex-start',gap:7}}>
          <input type="checkbox" checked={selected.includes(name)} disabled={busy||required.has(name)} onChange={e=>toggle(name,e.target.checked)}/>
          <span>{name}{required.has(name)?' (required by dashboard)':''}</span>
        </label>)}
      </div>
      {dependencies['Payroll Dashboard']&&<p style={{fontSize:13}}>The interactive Payroll Dashboard requires the Payroll Register and a hidden support sheet. Clear the dashboard selection to omit those supporting tabs.</p>}
      <button type="button" disabled={busy||!selected.length} onClick={download}>{busy?'Exporting…':'Download Selected Sheets (.xlsx)'}</button>
    </>}
  </details>;
}
