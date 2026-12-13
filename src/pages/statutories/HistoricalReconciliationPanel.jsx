import { useEffect, useMemo, useState } from "react";
import { apiRequest, apiDownload, saveDownloadedBlob } from "../../services/api";

const panel = {border:"1px solid #d8e1d9",borderRadius:12,background:"#fff",padding:18,marginTop:14};
const field = {padding:9,border:"1px solid #c6d4c9",borderRadius:8,maxWidth:"100%"};

export default function HistoricalReconciliationPanel({batchId,onVerified}) {
  const base="/api/reports/consolidated-statutory";
  const [review,setReview]=useState(null);
  const [sourceId,setSourceId]=useState("");
  const [filter,setFilter]=useState("");
  const [search,setSearch]=useState("");
  const [options,setOptions]=useState({employees:[],locations:[]});
  const [suggestions,setSuggestions]=useState(null);
  const [assessment,setAssessment]=useState(null);
  const [assessmentCategory,setAssessmentCategory]=useState("ALL");
  const [assessmentPage,setAssessmentPage]=useState(0);
  const [selectedExitedIds,setSelectedExitedIds]=useState([]);
  const [bulkExitNote,setBulkExitNote]=useState("");
  const [employeeId,setEmployeeId]=useState("");
  const [exitedHistorical,setExitedHistorical]=useState(false);
  const [locationId,setLocationId]=useState("");
  const [note,setNote]=useState("");
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");

  async function load() {
    const data=await apiRequest(`${base}/historical/batches/${encodeURIComponent(batchId)}/reconciliation`);
    setReview(data.data);
    if(!data.data.unresolved.some(x=>x.sourceId===sourceId)) setSourceId("");
  }
  useEffect(()=>{
    let active=true;
    apiRequest(`${base}/historical/batches/${encodeURIComponent(batchId)}/reconciliation`)
      .then(x=>{if(active) setReview(x.data);})
      .catch(e=>{if(active) setError(e.message);});
    return ()=>{active=false;};
  },[batchId]);
  useEffect(()=>{
    if(search.trim().length<2){setOptions({employees:[],locations:[]});return;}
    let active=true;
    const t=setTimeout(()=>{
      apiRequest(`${base}/historical/match-options?search=${encodeURIComponent(search)}`)
        .then(x=>{if(active) setOptions(x.data||{employees:[],locations:[]});})
        .catch(e=>{if(active) setError(e.message);});
    },300);
    return ()=>{active=false;clearTimeout(t);};
  },[search]);
  const rows=useMemo(()=> (review?.unresolved||[]).filter(x=>(
    [x.employeeNo,x.employeeName,x.period].join(" ").toLowerCase().includes(filter.toLowerCase())
  )).slice(0,25),[review,filter]);
  async function downloadAssessment(){
    setBusy("assessmentExport");setError("");
    try{
      const file=await apiDownload(`${base}/historical/batches/${encodeURIComponent(batchId)}/review-assessment.xlsx`);
      saveDownloadedBlob(file);
      setMessage("Complete read-only HR assessment exported. Suggested employee matches are not approved.");
    }catch(e){setError(e.message);}finally{setBusy("");}
  }
  async function assessAll(){
    setBusy("assessment");setError("");
    try{
      const result=await apiRequest(`${base}/historical/batches/${encodeURIComponent(batchId)}/review-assessment`);
      setAssessment(result.data);
    }catch(e){setError(e.message);}finally{setBusy("");}
  }
  async function saveSelectedExits(){
    if(selectedExitedIds.length===0||bulkExitNote.trim().length<12){
      setError("Select the confirmed exited source rows and enter a supporting HR confirmation note.");return;
    }
    setBusy("bulkExited");setError("");setMessage("");
    try{
      const response=await apiRequest(`${base}/historical/batches/${encodeURIComponent(batchId)}/exited-bulk`,{
        method:"POST",body:{sourceIds:selectedExitedIds,reviewNote:bulkExitNote.trim()}
      });
      setMessage(`${response.data.recorded} exited historical source rows recorded without employee numbers or assumed branches.`);
      setSelectedExitedIds([]);setAssessment(null);setBulkExitNote("");
      await load();
    }catch(e){setError(e.message);}finally{setBusy("");}
  }
  async function suggestCandidates(){
    if(!sourceId){setError("Select a historical source row first.");return;}
    setBusy("suggestions");setError("");
    try {
      const result=await apiRequest(`${base}/historical/batches/${encodeURIComponent(batchId)}/candidates?sourceId=${encodeURIComponent(sourceId)}`);
      setSuggestions(result.data);
    }catch(e){setError(e.message);}finally{setBusy("");}
  }
  async function submit(){
    if(!sourceId||!employeeId||!locationId||note.trim().length<12){
      setError("Choose a source row, verified employee, historical branch, and review note of at least 12 characters.");return;
    }
    setBusy("match");setError("");setMessage("");
    try{
      await apiRequest(`${base}/historical/batches/${encodeURIComponent(batchId)}/matches`,{
        method:"POST",body:{sourceId,employeeId,locationId,reviewNote:note}
      });
      setMessage("Historical employee and branch match saved to the audit trail.");
      setEmployeeId("");setLocationId("");setNote("");setSearch("");setSourceId("");
      await load();
      setAssessment(null);
    }catch(e){setError(e.message);}finally{setBusy("");}
  }
  async function recordExited(){
    if(!sourceId||note.trim().length<12){
      setError("Select a source row and supply an HR exit-status evidence note of at least 12 characters.");return;
    }
    setBusy("exit");setError("");setMessage("");
    try{
      await apiRequest(`${base}/historical/batches/${encodeURIComponent(batchId)}/exited-historical`,{
        method:"POST",body:{sourceId,locationId:locationId||null,reviewNote:note}
      });
      setMessage("Recorded as an exited historical employee. No employee number was assigned.");
      setSourceId("");setNote("");setLocationId("");setEmployeeId("");setSearch("");setExitedHistorical(false);
      setAssessment(null);
      await load();
    }catch(e){setError(e.message);}finally{setBusy("");}
  }
  async function verify(){
    setBusy("verify");setError("");setMessage("");
    try{
      await apiRequest(`${base}/historical/batches/${encodeURIComponent(batchId)}/verify`,{method:"POST",body:{}});
      setMessage("Historical source batch verified for reporting. No payroll or remittance data changed.");
      await load();onVerified?.();
    }catch(e){setError(e.message);}finally{setBusy("");}
  }
  return <section style={panel} aria-label="Historical employee reconciliation">
    <h3 style={{fontSize:18,margin:"0 0 8px"}}>Historical employee & branch reconciliation</h3>
    {!review ? <p>Loading reconciliation…</p> : <>
      <p><strong>{review.reviewed} of {review.total}</strong> source rows reviewed · {review.unresolved.length} pending · Status: {review.status}</p>
      <p style={{color:"#617367"}}>Historical branch must be confirmed from the period of the source record. The employee's current branch is only a suggestion, not evidence.</p>
      {review.status==="PENDING_RECONCILIATION" && <>
        <button type="button" disabled={!!busy} onClick={assessAll}>Assess all historical rows</button>
        <button type="button" disabled={!!busy} onClick={downloadAssessment}>Download complete HR review assessment (.xlsx)</button>
        {assessment && <section style={{...panel,background:"#fafcf9"}} aria-label="Historical identity assessment">
          <h4>Identity review queue — {assessment.summary.total} rows</h4>
          <p>Already reviewed: {assessment.summary.reviewed} · Exact number and name: {assessment.summary.exactNumberAndName} · Number only: {assessment.summary.numberOnly} · Name only: {assessment.summary.nameOnly} · Conflicts: {assessment.summary.conflict} · Ambiguous: {assessment.summary.ambiguous} · Unmatched: {assessment.summary.unmatched}</p>
          <p>Suggestions never approve identity or historical branch.</p>
          <label style={{display:"grid",gap:6}}>Filter identity findings
            <select value={assessmentCategory} onChange={e=>{setAssessmentCategory(e.target.value);setAssessmentPage(0);}} style={field}>
              <option value="ALL">All</option>
              {["EXACT_NUMBER_AND_NAME","NUMBER_ONLY_REVIEW","NAME_ONLY_REVIEW","CONFLICT_REVIEW","AMBIGUOUS_REVIEW","UNMATCHED","ALREADY_REVIEWED"].map(v=>
                <option key={v} value={v}>{v.replaceAll("_"," ")}</option>)}
            </select>
          </label>
          <div style={{maxHeight:320,overflow:"auto"}}>
            {assessment.assessments.filter(x=>assessmentCategory==="ALL" || x.classification===assessmentCategory)
              .slice(assessmentPage*50,(assessmentPage+1)*50).map(x=><div key={x.sourceId} style={{padding:8,borderBottom:"1px solid #d8e1d9"}}>
                <strong>{x.employeeNo||"No number"} · {x.employeeName}</strong> — {x.classification.replaceAll("_"," ")}
                <div><small>{x.sourceSheet} · {x.period} · {x.candidates.length} candidate(s)</small></div>
                {x.classification==="UNMATCHED" && <label style={{display:"inline-flex",alignItems:"center",gap:6}}>
                  <input type="checkbox" checked={selectedExitedIds.includes(x.sourceId)}
                    onChange={e=>setSelectedExitedIds(ids=>e.target.checked?[...ids,x.sourceId]:ids.filter(s=>s!==x.sourceId))} />
                  HR confirms exited historical record
                </label>}
                {x.classification!=="ALREADY_REVIEWED" && <button type="button" onClick={()=>{
                  setFilter(x.employeeName||x.employeeNo);setSourceId(x.sourceId);setSuggestions(null);setEmployeeId("");
                }}>Review row</button>}
              </div>)}
          </div>
          <div style={{display:"flex",gap:12,alignItems:"center",marginTop:10}}>
            <button type="button" disabled={assessmentPage===0} onClick={()=>setAssessmentPage(p=>Math.max(0,p-1))}>Previous 50</button>
            <span>Page {assessmentPage+1} of {Math.max(1,Math.ceil(assessment.assessments.filter(x=>assessmentCategory==="ALL"||x.classification===assessmentCategory).length/50))}</span>
            <button type="button" disabled={(assessmentPage+1)*50>=assessment.assessments.filter(x=>assessmentCategory==="ALL"||x.classification===assessmentCategory).length}
              onClick={()=>setAssessmentPage(p=>p+1)}>Next 50</button>
          </div>
          {selectedExitedIds.length>0 && <>
            <p>{selectedExitedIds.length} specifically selected exited historical rows. This is not a bulk auto-match.</p>
            <label style={{display:"grid",gap:6}}>HR confirmation evidence for selected rows
              <textarea style={field} rows={3} value={bulkExitNote} onChange={e=>setBulkExitNote(e.target.value)}
                placeholder="Reference the HR confirmation of exited status, date, and available evidence"/>
            </label>
            <button type="button" disabled={!!busy||bulkExitNote.trim().length<12} onClick={saveSelectedExits}>
              Record {selectedExitedIds.length} selected exited historical rows
            </button>
          </>}
        </section>}
      </>}
      {review.status==="PENDING_RECONCILIATION" && review.unresolved.length>0 && <>
        <label style={{display:"grid",gap:6,marginBottom:12}}>Filter unmatched source rows
          <input style={field} placeholder="Employee name or number" value={filter} onChange={e=>setFilter(e.target.value)} />
        </label>
        <label style={{display:"grid",gap:6,marginBottom:12}}>Select historical source row
          <select value={sourceId} onChange={e=>{setSourceId(e.target.value);setSuggestions(null);setEmployeeId("");}} style={field}>
            <option value="">Choose a source row</option>
            {rows.map(x=><option key={x.sourceId} value={x.sourceId}>
              {x.employeeNo||"No employee number"} · {x.employeeName} · {x.period} · {x.sourceSheet}
            </option>)}
          </select>
        </label>
        <button type="button" disabled={!!busy||!sourceId} onClick={suggestCandidates}>Suggest exact identity matches (review required)</button>
        {suggestions && <section aria-label="Read-only match suggestions"><p>{suggestions.candidates.length} exact candidate(s) found. {suggestions.ambiguous?"Identity is ambiguous or no exact match exists.":"A unique exact candidate is available for HR review."} No candidate is automatically approved.</p><ul>{suggestions.candidates.map(x=><li key={x.employeeId}>{x.employeeNo} — {x.employeeName} ({x.matchReason.replaceAll("_"," ").toLowerCase()})</li>)}</ul></section>}
        <label style={{display:"flex",gap:8,marginBottom:12}}>
          <input type="checkbox" checked={exitedHistorical} onChange={e=>setExitedHistorical(e.target.checked)} />
          Exited historical employee — no CHRiS employee number available
        </label>
        {exitedHistorical && <p>For exited historical staff, the source name is retained. An employee number is not required. Leave the historical branch blank when there is no reliable evidence; the record stays in the combined register and is not assigned to a branch.</p>}
        {!exitedHistorical && <label style={{display:"grid",gap:6,marginBottom:12}}>Search CHRiS employee
          <input style={field} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Type employee name or ID" />
        </label>}
        {!exitedHistorical && <label style={{display:"grid",gap:6,marginBottom:12}}>Verified employee
          <select style={field} value={employeeId} onChange={e=>setEmployeeId(e.target.value)}>
            <option value="">Select matching employee</option>
            {options.employees.map(x=><option key={x.id} value={x.id}>{x.employeeNumber} · {x.name}</option>)}
          </select>
        </label>}
        <label style={{display:"grid",gap:6,marginBottom:12}}>Verified historical branch
          <select style={field} value={locationId} onChange={e=>setLocationId(e.target.value)}>
            <option value="">{exitedHistorical ? "Historical branch not established (Combined only)" : "Select branch for historical period"}</option>
            {options.locations.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <label style={{display:"grid",gap:6,marginBottom:12}}>HR review note / evidence reference
          <textarea rows={3} style={field} value={note} onChange={e=>setNote(e.target.value)}
            placeholder="Explain how employee identity and the historical branch were verified; mention legacy employee ID if different" />
        </label>
        <button type="button" disabled={!!busy} onClick={exitedHistorical?recordExited:submit}>{exitedHistorical?"Record exited historical employee":"Save reviewed match"}</button>
      </>}
      {review.status==="PENDING_RECONCILIATION" && <>
        <p>{review.canVerify ? "All rows are matched and no blocking source discrepancies remain." :
          "Final verification is disabled until every source row is matched and blocking discrepancies are resolved."}</p>
        <button type="button" disabled={!!busy||!review.canVerify} onClick={verify}>Verify historical batch for reporting</button>
      </>}
      {review.sourceExceptions?.length>0 && <details><summary>Source validation findings ({review.sourceExceptions.length})</summary>
        <div style={{maxHeight:240,overflow:"auto"}}>{review.sourceExceptions.slice(0,100).map((x,i)=>
          <p key={i}>{x.code} — {x.employeeNo||x.employeeName||x.sheet||"Record"} {x.rowNumber? `row ${x.rowNumber}`:""}</p>)}</div></details>}
    </>}
    {error&&<p role="alert" style={{color:"#a33"}}>{error}</p>}
    {message&&<p role="status" style={{color:"#17603f"}}>{message}</p>}
  </section>;
}
