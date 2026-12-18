import {useId,useCallback,useEffect,useMemo,useState} from 'react';
import EmployeeSearchSelect from '../EmployeeSearchSelect';
import {apiRequest} from '../../services/api';
import './simple-disciplinary.css';
const human=v=>String(v||'').replaceAll('_',' ').toLowerCase().replace(/\b\w/g,c=>c.toUpperCase());
const labels={SCREENING:'HR screening',EMPLOYEE_RESPONSE:'Employee response',REVIEW:'Review & findings',DECISION:'Decision approval',DECIDED:'Decision & appeal period',APPEAL:'Independent appeal',CLOSED:'Closed'};
function ownerChoices(owners) {
  const labels = owners.map(owner =>
    [owner.name, owner.assignment?.employeeNumber, owner.assignment?.title, owner.roles.filter(role=>role!==owner.assignment?.title).join(', ')].filter(Boolean).join(' · ')
  );
  return owners.map((owner, index) => ({
    id: owner.id,
    text: labels.indexOf(labels[index]) === labels.lastIndexOf(labels[index])
      ? labels[index] : labels[index] + ' · ' + owner.id
  }));
}

function NamedOwnerSelect({label,choices,value,onSelect}){
 return <label>{label}
   <select required value={value||''} onChange={event=>onSelect(event.target.value)}>
    <option value="">Select {label.toLowerCase()}</option>
    {choices.map(choice=><option key={choice.id} value={choice.id}>{choice.text}</option>)}
   </select>
   {!choices.length&&<small>No eligible selection. Check the case branch, reporter and account status.</small>}
 </label>;
}

function OwnerSearch({label, choices, value, onSelect}) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const selected = choices.find(choice => choice.id === value);
  return <div>
    <label htmlFor={listId + '-input'}>{label}</label>
    <input id={listId + '-input'} list={listId} required autoComplete="off"
      placeholder="Search by name or role" value={selected?.text ?? query}
      onFocus={event => event.target.select()}
      onChange={event => {
        const input = event.target;
        const match = choices.find(choice => choice.text === input.value);
        input.setCustomValidity(input.value && !match ? 'Select an eligible owner from the list.' : '');
        setQuery(match ? '' : input.value);
        onSelect(match?.id ?? '');
      }} />
    {!choices.length && <small>No eligible account available. Check the employee branch, designation and CHRiS access.</small>}
    <datalist id={listId}>{choices.map(choice =>
      <option key={choice.id} value={choice.text} />
    )}</datalist>
  </div>;
}

const ownerFields=[['hrOwnerId','HR coordinator'],['reviewerUserId','Investigator / reviewer'],['decisionOwnerId','Decision authority'],['appealOwnerId','Independent appeal reviewer']];
const blank={employeeNumber:'',incidentDate:'',allegation:'',incidentSummary:'',hrOwnerId:'',reviewerUserId:'',decisionOwnerId:'',appealOwnerId:''};
const titles={RETURN_REPORT:'Return for clarification',RESUBMIT:'Resubmit report',SCREEN_CLOSE:'Close after screening',ISSUE_QUERY:'Issue query',ACKNOWLEDGE:'Acknowledge receipt',RESPOND:'Submit response',RECORD_NO_RESPONSE:'Record no response',SUBMIT_FINDINGS:'Submit findings',DECIDE:'Issue decision',APPEAL:'Submit appeal',APPEAL_DECIDE:'Issue appeal decision',CLOSE:'Close case',EXTEND_DEADLINE:'Extend task deadline',EXTEND_APPEAL:'Extend appeal deadline',ADOPT:'Move into new workflow'};
function actions(row,ess){const w=row.workflow,r=row.rights||{},out=[];if(!w)return r.hr?['ADOPT']:[];const stage=w.stage;
 if(ess){if(stage==='EMPLOYEE_RESPONSE')return ['RESPOND'];if(stage==='DECIDED'&&!w.appealResolved)return ['APPEAL'];return [];}
 if(r.hr&&stage==='SCREENING')out.push('RETURN_REPORT','SCREEN_CLOSE',...w.returnedForClarification?[]:['ISSUE_QUERY']);
 if(r.reporter&&w.returnedForClarification)out.push('RESUBMIT');
 if(r.hr&&stage==='EMPLOYEE_RESPONSE')out.push('RESPOND','RECORD_NO_RESPONSE');
 if(r.reviewer&&stage==='REVIEW')out.push('SUBMIT_FINDINGS');
 if((w.externalAuthority?r.hr:r.decider)&&stage==='DECISION')out.push('DECIDE');
 if(r.appeal&&stage==='APPEAL')out.push('APPEAL_DECIDE');
 if(r.hr&&stage==='DECIDED')out.push('CLOSE',...w.appealResolved?[]:['EXTEND_APPEAL']);
 if(r.hr&&w.dueDate&&!['DECIDED','CLOSED'].includes(stage))out.push('EXTEND_DEADLINE');return out;
}
export default function SimpleDisciplinaryWorkspace({essRequest}){
 const ess=!!essRequest,request=essRequest||apiRequest,base=ess?'/api/ess/disciplinary-workflow':'/api/disciplinary-workflow';
 const [rows,setRows]=useState([]),[owners,setOwners]=useState([]),[employees,setEmployees]=useState([]),[config,setConfig]=useState({targets:{screen:2,response:3,review:5,appeal:5},outcomes:[]}),[view,setView]=useState('tasks'),[selected,setSelected]=useState(''),[report,setReport]=useState(blank),[form,setForm]=useState({}),[action,setAction]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[detail,setDetail]=useState(null),[evidence,setEvidence]=useState({title:'',text:'',file:null});
 const employeeOptions = useMemo(() => employees.map((employee) => ({
  employeeNumber: employee.employeeNumber,
  employeeName: [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' '),
 })), [employees]);
 const load=useCallback(async()=>{try{const r=await request(base+'/cases');setRows(r.data||[]);if(!ess){const [o,c,e]=await Promise.all([request(base+'/owners'),request(base+'/configuration'),request(base+'/employee-options')]);setOwners(o.data||[]);setConfig(c.data);setEmployees(e.data||[]);}}catch(e){setError(e.message||'Unable to load cases.');}},[request,base,ess]);
 useEffect(()=>{let active=true;Promise.resolve().then(()=>{if(active)void load();});return()=>{active=false;};},[load]);
 const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn();await load();setNotice('Saved. The case record and audit history have been updated.');}catch(e){setError(e.message||'Unable to save.');}finally{setBusy(false);}};
 useEffect(()=>{let active=true;if(selected)request(`${base}/cases/${selected}`).then(r=>{if(active)setDetail(r.data);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[selected,rows,request,base]);
 const listRow=rows.find(x=>x.id===selected);
 const row=detail?.id===selected&&detail.workflow?.version===listRow?.workflow?.version?detail:listRow,w=row?.workflow,available=row?actions(row,ess):[];
 const mine=rows.filter(r=>r.workflow?.stage!=='CLOSED'&&(ess||r.workflow?.ownerUserId===config.userId));
 const shown=view==='tasks'?mine:rows;
 const ownerName=id=>owners.find(o=>o.id===id)?.name||'Not assigned';
 const field=(key,label,type='text',required=true)=><label>{label}<input type={type} required={required} value={form[key]||''} onChange={e=>setForm({...form,[key]:e.target.value})}/></label>;
 const eligible=(key,value)=>{
   const reporting=value===report;
   const number=reporting?report.employeeNumber:row?.employeeNumber;
   const location=reporting?employees.find(e=>e.employeeNumber===number)?.locationId:(row?.caseLocationId??listRow?.caseLocationId);
   const reporter=reporting?config.userId:row?.createdByUserId;
   return ownerChoices(owners.filter(({id,assignment:a})=>{
     if(!a)return true;
     if((number&&a.employeeNumber===number)||(location&&a.scope&&!a.scope.includes(location)))return false;
     if(key==='hrOwnerId')return a.coordinator&&(!number||(location&&location===a.home));
     if(value.originalReporterNumber&&a.employeeNumber===value.originalReporterNumber)return false;
     if(id===reporter&&!(key==='reviewerUserId'&&value.originalReporterNumber))return false;
     if(key==='decisionOwnerId')return a.decision&&(!a.localDecision||!number||(location&&location===a.home));
     if(key==='appealOwnerId')return a.appeal;
     return a.investigator;
   }));
 };
 const Picker=owners.some(o=>o.assignment)?NamedOwnerSelect:OwnerSearch;
 const assignments=(value,change)=><div className="sd-grid">
   {Picker===NamedOwnerSelect&&<div>
     <label><input style={{width:'auto'}} type="checkbox" checked={!!value.onBehalf}
       onChange={event=>change({...value,onBehalf:event.target.checked,originalReporterNumber:'',originalReportReference:'',reviewerUserId:''})}/> Entered on behalf of another employee</label>
     {value.onBehalf&&<>
       <EmployeeSearchSelect label="Original reporter" required options={employeeOptions} value={value.originalReporterNumber||''}
         onChange={originalReporterNumber=>change({...value,originalReporterNumber,reviewerUserId:''})}/>
       <label>Original report reference<input required value={value.originalReportReference||''} onChange={event=>change({...value,originalReportReference:event.target.value})}/></label>
     </>}
   </div>}
   {ownerFields.map(([key,label])=><Picker key={key+(value===report?report.employeeNumber:row?.id)} label={label}
     choices={eligible(key,value)} value={value[key]} onSelect={id=>change({...value,[key]:id})} />)}
 </div>;
 const download=async()=>{try{const r=await request(`${base}/cases/${row.id}/evidence-pack`);const url=URL.createObjectURL(new Blob([JSON.stringify(r.data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=row.caseNumber+'_Evidence_Pack.json';a.click();URL.revokeObjectURL(url);}catch(e){setError(e.message);}};
 return <section className="sd-workspace"><header><p className="sd-eyebrow">CHRiS · EMPLOYEE RELATIONS</p><h2>Disciplinary Procedures</h2><p>One case. A clear next action. A fair opportunity to respond.</p></header>
 <div className="sd-notice">Acknowledgement confirms receipt, not admission. People make decisions. This workspace does not change salary, employment status or payroll.</div>
 {error&&<p role="alert" className="sd-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
 <nav aria-label="Disciplinary views">{!ess&&<button onClick={()=>{setView('report');setSelected('');}}>Report an Issue</button>}<button onClick={()=>{setView('tasks');setSelected('');}}>My Pending Tasks ({mine.length})</button><button onClick={()=>{setView('track');setSelected('');}}>Track Cases ({rows.length})</button>{!ess&&config.canConfigure&&<button onClick={()=>setView('settings')}>Service Targets</button>}<button disabled={busy} onClick={load}>Refresh</button></nav>
 {view==='settings'&&!ess&&config.canConfigure&&<form onSubmit={e=>{e.preventDefault();run(()=>request(base+'/configuration',{method:'PUT',body:{targets:config.targets}}));}}><h3>Organization service targets</h3><p>Working days exclude weekends. HR can extend a deadline for holidays, approved policy requirements or reasonable accommodation. These are service targets, not automatic sanctions.</p><div className="sd-grid">{Object.entries(config.targets).map(([key,value])=><label key={key}>{human(key)} (working days)<input type="number" min="1" max="60" required value={value} onChange={e=>setConfig({...config,targets:{...config.targets,[key]:Number(e.target.value)}})}/></label>)}</div><button disabled={busy}>Save targets</button></form>}
 {view==='report'&&!ess&&<form onSubmit={e=>{e.preventDefault();if(!employeeOptions.some(employee=>employee.employeeNumber===report.employeeNumber)){setError('Search for and select an employee before submitting.');return;}run(async()=>{const r=await request(base+'/cases',{method:'POST',body:report});setReport(blank);setView('track');setSelected(r.data.id);});}}><h3>Report an Issue</h3><div className="sd-grid"><EmployeeSearchSelect required value={report.employeeNumber} options={employeeOptions} disabled={busy} onChange={employeeNumber=>setReport(current=>({...current,employeeNumber,hrOwnerId:"",reviewerUserId:"",decisionOwnerId:"",appealOwnerId:""}))} /><label>Incident date<input type="date" required value={report.incidentDate} onChange={e=>setReport({...report,incidentDate:e.target.value})}/></label><label>Allegation category<input required placeholder="For example: conduct, attendance or performance" value={report.allegation} onChange={e=>setReport({...report,allegation:e.target.value})}/></label></div><label>What happened? Give factual details.<textarea required maxLength="10000" value={report.incidentSummary} onChange={e=>setReport({...report,incidentSummary:e.target.value})}/></label><details open><summary>Assign the people responsible for this case</summary><p>Choose an HR coordinator, a reviewer independent of the reporter, a separate decision authority and an independent appeal reviewer. The employee cannot act as an owner.</p>{assignments(report,setReport)}</details><button disabled={busy}>Submit report</button></form>}
 {['tasks','track'].includes(view)&&<div className="sd-register">{!shown.length&&<p>No {view==='tasks'?'pending tasks':'cases'} to display.</p>}{shown.map(r=><button className="sd-case" key={r.id} onClick={()=>{setSelected(r.id);setAction('');setForm({});}}><strong>{r.caseNumber} · {r.employeeNumber}</strong><span>{labels[r.workflow?.stage]||'Existing case · '+human(r.status)}</span>{!ess&&<span>Owner: {ownerName(r.workflow?.ownerUserId)}</span>}{r.workflow?.dueDate&&<span>Due: {r.workflow.dueDate}</span>}</button>)}</div>}
 {row&&<article className="sd-detail"><h3>{row.caseNumber} · {row.employeeNumber}</h3><ol className="sd-stages">{Object.entries(labels).map(([key,label])=><li key={key} aria-current={w?.stage===key?'step':undefined}>{label}</li>)}</ol>
 {!ess&&w?.originalReport&&<p>Reported by {w.originalReport.name} · {w.originalReport.employeeNumber} · Reference {w.originalReport.reference} · Entered by {ownerName(w.originalReport.enteredBy)}</p>}
 {!ess&&w?.externalAuthority&&<p>Decision authority — {w.externalAuthority.name} · {w.externalAuthority.employeeNumber}. {w.recordedBy?<>Recorded by {ownerName(w.recordedBy)} on {w.recordedAt} · Decision date {w.decisionAt} · Reference {w.externalDecisionReference}</>:'HR records the decision made outside CHRiS.'}</p>}
 {!ess&&<><p><strong>Reported issue:</strong> {row.incidentSummary}</p><p>Category: {row.allegation}</p><p>Current owner: {ownerName(w?.ownerUserId)} · Due: {w?.dueDate||'No task deadline'}</p></>}
 {w?.queryText&&<div className="sd-record"><h4>Query</h4><p>{w.queryText}</p>{ess&&w.stage==='EMPLOYEE_RESPONSE'&&!w.acknowledgedAt&&<button disabled={busy} onClick={()=>run(()=>request(`${base}/cases/${row.id}/actions`,{method:'POST',body:{action:'ACKNOWLEDGE',expectedVersion:w.version,notes:'Receipt acknowledged, not an admission.'}}))}>Acknowledge receipt</button>}{w.acknowledgedAt&&<small>Receipt acknowledged: {w.acknowledgedAt}</small>}</div>}
 {w?.responseText&&<div className="sd-record"><h4>Employee response</h4><p>{w.responseText}</p><small>{w.responseAt}</small></div>}
 {!ess&&w?.findings&&<div className="sd-record"><h4>Findings</h4><p>{w.findings}</p><p>{w.hearingRecord||w.hearingNotRequiredReason}</p></div>}
 {w?.decisionText&&<div className="sd-record"><h4>{w.originalOutcome?"Original decision":"Decision"} · {human(w.originalOutcome||w.outcome)}</h4><p>{w.decisionText}</p><p>Appeal deadline: {w.appealDueDate}</p>{w.warningExpiryDate&&<p>Warning review: {w.warningReviewDate} · Expiry: {w.warningExpiryDate}</p>}{w.correctiveAction&&<p>Corrective action: {w.correctiveAction}</p>}</div>}
 {w?.appealText&&<div className="sd-record"><h4>Appeal</h4><p>{w.appealText}</p>{w.appealDecision&&<p><strong>Appeal outcome: {human(w.outcome)}.</strong> {w.appealDecision}</p>}</div>}
 {available.length>0&&<form onSubmit={e=>{e.preventDefault();run(async()=>{await request(`${base}/cases/${row.id}/actions`,{method:'POST',body:{...form,action,expectedVersion:w?.version}});setAction('');setForm({});});}}><h4>Next action</h4><label>Action<select required value={action} onChange={e=>{setAction(e.target.value);setForm({});}}><option value="">Select action</option>{available.map(a=><option key={a} value={a}>{a==='DECIDE'&&w?.externalAuthority?'Record external decision':titles[a]}</option>)}</select></label>
 {action==='ADOPT'&&assignments(form,setForm)}
 {action==='DECIDE'&&w?.externalAuthority&&<div className="sd-grid">{field('externalDecisionDate','Date of external decision','date')}{field('externalDecisionReference','Decision document or meeting reference')}</div>}
 {['SCREEN_CLOSE','DECIDE','APPEAL_DECIDE'].includes(action)&&<label>Outcome<select required value={form.outcome||''} onChange={e=>setForm({...form,outcome:e.target.value})}><option value="">Select outcome</option>{(action==='SCREEN_CLOSE'?['NO_CASE_ESTABLISHED','COUNSELLING']:config.outcomes).map(o=><option key={o} value={o}>{human(o)}</option>)}</select></label>}
 {['ISSUE_QUERY','SCREEN_CLOSE','DECIDE','APPEAL_DECIDE'].includes(action)&&<label>{action==='ISSUE_QUERY'?'Query shared with employee':'Decision and reasons shared with employee'}<textarea required maxLength="10000" value={form.publicText||''} onChange={e=>setForm({...form,publicText:e.target.value})}/></label>}
 {action==='SUBMIT_FINDINGS'&&<><label>Hearing / meeting record (if held)<textarea value={form.hearingRecord||''} onChange={e=>setForm({...form,hearingRecord:e.target.value})}/></label><label>Reason a hearing is not required (if no hearing)<textarea required={!form.hearingRecord} value={form.hearingNotRequiredReason||''} onChange={e=>setForm({...form,hearingNotRequiredReason:e.target.value})}/></label></>}
 {['DECIDE','APPEAL_DECIDE'].includes(action)&&<>{['WRITTEN_WARNING','FINAL_WRITTEN_WARNING'].includes(form.outcome)&&<div className="sd-grid">{field('warningReviewDate','Warning review date','date')}{field('warningExpiryDate','Warning expiry date','date')}</div>}{field('policyReference','Approved policy clause','text',form.outcome==='POLICY_ACTION')}<label>Corrective action / follow-up<textarea value={form.correctiveAction||''} onChange={e=>setForm({...form,correctiveAction:e.target.value})}/></label></>}
 {['EXTEND_DEADLINE','EXTEND_APPEAL'].includes(action)&&field('dueDate','New deadline','date')}
 {action&&<><label>{action==='RESPOND'?'Your response / response received by HR':action==='APPEAL'?'Your grounds of appeal':'Reason / record'}<textarea required maxLength="10000" value={form.notes||''} onChange={e=>setForm({...form,notes:e.target.value})}/></label><button disabled={busy}>{busy?'Saving…':action==='DECIDE'&&w?.externalAuthority?'Record external decision':titles[action]}</button></>}
 </form>}
 {(!ess||w?.stage==='EMPLOYEE_RESPONSE')&&<details><summary>Add supporting evidence</summary><form onSubmit={e=>{e.preventDefault();run(async()=>{let attachment=null;if(evidence.file){if(evidence.file.size>5*1024*1024)throw Error('Maximum file size is 5 MB.');attachment=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve({fileName:evidence.file.name,mimeType:evidence.file.type,dataUrl:r.result});r.onerror=reject;r.readAsDataURL(evidence.file);});}await request(`${base}/cases/${row.id}/evidence`,{method:'POST',body:{title:evidence.title,text:evidence.text,attachment}});setEvidence({title:'',text:'',file:null});});}}><label>Evidence title<input required value={evidence.title} onChange={e=>setEvidence({...evidence,title:e.target.value})}/></label><label>Evidence notes<textarea value={evidence.text} onChange={e=>setEvidence({...evidence,text:e.target.value})}/></label><label>PDF, JPG or PNG · maximum 5 MB<input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={e=>setEvidence({...evidence,file:e.target.files?.[0]||null})}/></label><button disabled={busy}>Add evidence</button></form></details>}
 {!ess&&<><button onClick={download}>Download Evidence Pack</button><details><summary>Case history and notification status</summary>{(row.history||[]).map(e=><div className="sd-record" key={e.id}><strong>{human(e.action)} · {new Date(e.at).toLocaleString('en-NG')}</strong><p>{e.notes}</p></div>)}<p>Notification attempts: {(row.delivery||[]).length}. Provider accepted: {(row.delivery||[]).filter(e=>e.status==='SENT').length}. Pending: {(row.delivery||[]).filter(e=>e.status==='QUEUED'&&e.attempts<5).length}. Failed after retries: {(row.delivery||[]).filter(e=>e.status==='QUEUED'&&e.attempts>=5).length}. Cancelled obsolete notices: {(row.delivery||[]).filter(e=>e.status==='CANCELLED').length}. Provider acceptance does not confirm inbox delivery.</p></details></>}
 {!w&&<p>This existing case and its history are preserved. An HR officer can explicitly move an open case into the new workflow.</p>}
 </article>}
 </section>;
}
