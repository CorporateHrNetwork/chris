const VERSION = 'CHRIS-DISCIPLINE-2';
const OUTCOMES = ['NO_CASE_ESTABLISHED','COUNSELLING','WRITTEN_WARNING','FINAL_WRITTEN_WARNING','POLICY_ACTION','REFER_EMPLOYMENT_ACTION'];
const DEFAULT_TARGETS = { screen: 2, response: 3, review: 5, appeal: 5 };
const STAGES = ['SCREENING','EMPLOYEE_RESPONSE','REVIEW','DECISION','DECIDED','APPEAL','CLOSED'];
function fail(message, statusCode=409) { return Object.assign(new Error(message), {statusCode,code:'DISCIPLINARY_WORKFLOW_CONTROL'}); }
function required(v,label) { const s=String(v||'').trim(); if(!s||s.length>10000)throw fail(`${label} is required (maximum 10,000 characters).`,400); return s; }
function dateOnly(v) { const s=String(v||'').slice(0,10); const d=new Date(s+'T00:00:00Z'); if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==s)throw fail('A valid calendar date is required.',400); return s; }
function today(now=new Date()) { return new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(now); }
function workingDate(start,days) { const d=new Date(dateOnly(start)+'T12:00:00Z'); for(let n=0;n<days;){d.setUTCDate(d.getUTCDate()+1);if(![0,6].includes(d.getUTCDay()))n++;}return d.toISOString().slice(0,10); }
function targets(input={}) { return Object.fromEntries(Object.entries(DEFAULT_TARGETS).map(([k,v])=>{const n=Number(input[k]??v);if(!Number.isInteger(n)||n<1||n>60)throw fail('Service targets must be between 1 and 60 working days.',400);return [k,n];})); }
function head(roles=[]) { return roles.some(r=>/^(HEAD[_ ](?:OF )?(?:HR|HUMAN RESOURCES)(?: & ADMIN(?:ISTRATION)?)?|HR & ADMIN MANAGER|HR MANAGER)$/i.test(String(r).trim())); }
function hr(roles=[]) {return head(roles)||roles.some(r=>/^(?:BRANCH HR(?: & ADMIN)?(?: OFFICER)?|HR (?:&|AND) ADMIN OFFICER(?: - BRANCH)?|HR OFFICER)$/i.test(String(r).trim()));}
function reduce(state,action,input,rights,day) {
 const s={...state}; const note=required(input.notes,'Reason / record');
 const need=(ok,message)=>{if(!ok)throw fail(message,403);};
 if(action==='EXTEND_DEADLINE'){need(rights.hr,'Only the HR coordinator can extend a deadline.');if(!s.dueDate||['DECIDED','CLOSED'].includes(s.stage))throw fail('This stage has no extendable deadline.');const due=dateOnly(input.dueDate);if(due<=s.dueDate||due<=day)throw fail('The new deadline must be after the current deadline and today.');s.dueDate=due;}
 else if(action==='RETURN_REPORT'){need(rights.hr&&s.stage==='SCREENING','Only HR can return a report during screening.');s.returnedForClarification=true;s.ownerUserId=s.reporterUserId;}
 else if(action==='RESUBMIT'){need(rights.reporter&&s.stage==='SCREENING'&&s.returnedForClarification,'Only the reporter can resubmit a returned report.');s.returnedForClarification=false;s.ownerUserId=s.hrOwnerId;s.dueDate=workingDate(day,s.targets.screen);}
 else if(action==='SCREEN_CLOSE'){need(rights.hr&&s.stage==='SCREENING','Only HR can close at screening.');if(!['NO_CASE_ESTABLISHED','COUNSELLING'].includes(input.outcome))throw fail('Screening closure supports no case established or informal counselling only.');s.stage='CLOSED';s.outcome=input.outcome;s.decisionText=required(input.publicText,'Closure message for employee');s.closedAt=day;s.ownerUserId=null;s.dueDate=null;}
 else if(action==='ISSUE_QUERY'){need(rights.hr&&s.stage==='SCREENING'&&!s.returnedForClarification,'HR screening must be completed before issuing a query.');s.queryText=required(input.publicText,'Query to employee');s.stage='EMPLOYEE_RESPONSE';s.ownerUserId=s.employeeUserId||s.hrOwnerId;s.queryIssuedAt=day;s.dueDate=workingDate(day,s.targets.response);}
 else if(action==='ACKNOWLEDGE'){need(rights.employee&&s.queryText&&s.stage!=='CLOSED','Only the employee can acknowledge this query.');s.acknowledgedAt=s.acknowledgedAt||day;}
 else if(action==='RESPOND'){need((rights.employee||rights.hr)&&s.stage==='EMPLOYEE_RESPONSE','Only this employee or the HR coordinator may record a response.');s.responseText=note;s.responseAt=day;s.responseRecordedBy=rights.employee?'EMPLOYEE':'HR_ON_BEHALF';s.stage='REVIEW';s.ownerUserId=s.reviewerUserId;s.dueDate=workingDate(day,s.targets.review);}
 else if(action==='RECORD_NO_RESPONSE'){need(rights.hr&&s.stage==='EMPLOYEE_RESPONSE','Only HR can record an unanswered query.');if(day<=s.dueDate)throw fail('The response deadline has not passed.');s.noResponseReason=note;s.stage='REVIEW';s.ownerUserId=s.reviewerUserId;s.dueDate=workingDate(day,s.targets.review);}
 else if(action==='SUBMIT_FINDINGS'){need(rights.reviewer&&s.stage==='REVIEW','Only the assigned reviewer may submit findings.');s.findings=note;s.hearingRecord=String(input.hearingRecord||'').trim();s.hearingNotRequiredReason=s.hearingRecord?null:required(input.hearingNotRequiredReason,'Reason a hearing is not required');s.stage='DECISION';s.ownerUserId=s.externalAuthority?s.hrOwnerId:s.decisionOwnerId;s.dueDate=workingDate(day,s.targets.review);}
 else if(action==='DECIDE'){if(s.externalAuthority){
   need(rights.hr&&s.stage==='DECISION','Only authorised HR can record a completed external decision.');
   const date=dateOnly(input.externalDecisionDate);
   if(date>day||new Date(date).toISOString().slice(0,10)!==date)throw fail('Enter a valid decision date no later than today.');
   s.externalDecisionReference=required(input.externalDecisionReference,'Decision document or meeting reference');
   s.recordedBy=rights.userId;s.recordedAt=day;s.decisionAt=date;s.decisionBy=s.decisionOwnerId||null;
  }else{
   need(rights.decider&&s.stage==='DECISION','Only the assigned approval authority may decide this case.');
   s.decisionAt=day;s.decisionBy=rights.userId;
  }if(!OUTCOMES.includes(input.outcome))throw fail('Select a permitted outcome.');s.outcome=input.outcome;s.decisionText=required(input.publicText,'Decision letter / reasons for employee');s.stage='DECIDED';s.ownerUserId=s.hrOwnerId;s.dueDate=null;s.appealDueDate=workingDate(day,s.targets.appeal);if(['WRITTEN_WARNING','FINAL_WRITTEN_WARNING'].includes(s.outcome)){s.warningReviewDate=dateOnly(input.warningReviewDate);s.warningExpiryDate=dateOnly(input.warningExpiryDate);if(s.warningReviewDate<day||s.warningExpiryDate<s.warningReviewDate)throw fail('Warning dates must follow the decision and review dates.');}s.correctiveAction=String(input.correctiveAction||'').trim();}
 else if(action==='APPEAL'){need(rights.employee&&s.stage==='DECIDED'&&!s.appealResolved,'Only the employee can appeal a communicated decision.');if(day>s.appealDueDate)throw fail('The appeal period has ended. Contact HR to request an extension.');s.appealText=note;s.stage='APPEAL';s.ownerUserId=s.appealOwnerId;s.dueDate=workingDate(day,s.targets.review);}
 else if(action==='APPEAL_DECIDE'){need(rights.appeal&&s.stage==='APPEAL','Only the independent appeal reviewer can decide the appeal.');if(!OUTCOMES.includes(input.outcome))throw fail('Select a permitted outcome.');s.originalOutcome=s.originalOutcome||s.outcome;s.outcome=input.outcome;if(['WRITTEN_WARNING','FINAL_WRITTEN_WARNING'].includes(s.outcome)){s.warningReviewDate=dateOnly(input.warningReviewDate);s.warningExpiryDate=dateOnly(input.warningExpiryDate);if(s.warningReviewDate<day||s.warningExpiryDate<s.warningReviewDate)throw fail('Record valid warning review and expiry dates.');}else{s.warningReviewDate=null;s.warningExpiryDate=null;}s.correctiveAction=String(input.correctiveAction||'').trim();s.appealDecision=required(input.publicText,'Appeal decision for employee');s.appealDecisionAt=day;s.stage='DECIDED';s.ownerUserId=s.hrOwnerId;s.dueDate=null;s.appealResolved=true;}
 else if(action==='EXTEND_APPEAL'){need(rights.hr&&s.stage==='DECIDED'&&!s.appealResolved,'Only HR can extend an open appeal period.');const due=dateOnly(input.dueDate);if(due<=s.appealDueDate||due<=day)throw fail('Choose a later future appeal deadline.');s.appealDueDate=due;}
 else if(action==='CLOSE'){need(rights.hr&&s.stage==='DECIDED','Only HR may close a decided case.');if(!s.appealResolved&&day<=s.appealDueDate)throw fail('The appeal period must end or an appeal must be resolved before closure.');s.closureRecord=note;s.closedAt=day;s.stage='CLOSED';s.ownerUserId=null;s.dueDate=null;}
 else throw fail('Unknown workflow action.',400);
 return s;
}
module.exports={VERSION,OUTCOMES,STAGES,DEFAULT_TARGETS,fail,required,dateOnly,today,workingDate,targets,head,hr,reduce};
