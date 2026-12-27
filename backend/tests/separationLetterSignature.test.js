const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const moduleStub = { exports: {} };
const env = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/services/separationLetterApprovalService.js'), 'utf8'), {
  require: id => id === 'node:crypto' ? require(id) : {
    hasHeadHrRole: req => req.auth.roles?.includes('HEAD_HR'),
    isBranchHr: req => req.auth.roles?.includes('BRANCH_HR'),
    assertEmployeeNumberAccess: async ({req}) => { if (req.auth.organizationId !== 'org') throw new Error('Out of scope'); },
  }, module: moduleStub, Buffer, Date, process: { env },
});
const service = moduleStub.exports;
const head = { auth: { organizationId: 'org', userId: 'head', roles: ['HEAD_HR'] } };
const branch = { auth: { organizationId: 'org', userId: 'branch', roles: ['BRANCH_HR'] } };
const letter = { type: 'TERMINATION', heading: 'Termination With Cause', issueDate: '2026-12-27', cause: 'Established misconduct', policyReference: 'Section 10.2', offerReference: 'Clause 5', decision: 'Termination with effect from 15 December 2026.', signatory: 'Test Head', title: 'Head of HR' };
const signature = { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]), originalname: 'test.png' };
function fixture(exitType = "TERMINATION") {
  let latest = null;
  const attachments = new Map();
  const db = {
    $transaction: async cb => cb(db),
    employeeExitProcess: { findFirst: async ({where}) => where.organizationId === 'org' && where.id === 'exit' ? { id: 'exit', employeeId: 'emp', employee: {employeeNumber: 'E1'}, lastWorkingDay: new Date('2026-12-15'), exitType, terminationReasonClass: 'MISCONDUCT' } : null },
    organizationAudit: { findFirst: async () => latest, create: async ({data}) => (latest = {...data, id: 'rev'}) },
    user: {findMany: async () => [{id:'head',firstName:'Test',lastName:'Head',employee:{designation:{name:'Head of HR'}},userRoles:[{role:{name:'HEAD_HR'}}]}]},
    $executeRawUnsafe: async (_sql,id,org,exit,note,fileName,contentType,content) => attachments.set(id,{org,exit,note,fileName,contentType,content}),
    $queryRawUnsafe: async (sql,org,exit,id) => {
      const attachment = attachments.get(id);
      return sql.includes('FROM separation_letter_evidence') && attachment?.org === org && attachment?.exit === exit ? [attachment] : [];
    },
  };
  return {db,attachments,latest:()=>latest};
}
test('only the acting Head HR can upload their own signature, saved separately from audit JSON', async () => {
  const {db,attachments,latest} = fixture();
  await assert.rejects(service.changeSeparationLetter(db,branch,'exit',{confirmed:true,letter},false,null,signature), {statusCode:403});
  await assert.rejects(service.changeSeparationLetter(db,head,'exit',{confirmed:true,letter:{...letter,signatory:'Someone else'}},false,null,signature), {statusCode:400});
  await assert.rejects(service.changeSeparationLetter(db,head,'exit',{confirmed:true,letter},false,null,{buffer:Buffer.from('%PDF-test')}), {statusCode:400});
  const result = await service.changeSeparationLetter(db,head,'exit',{confirmed:true,letter},false,null,signature);
  assert.equal(result.status,'APPROVED');
  assert.equal(result.signatureImage,`data:image/png;base64,${signature.buffer.toString('base64')}`);
  assert.equal(attachments.size,1);
  assert.ok(latest().newValue.signatureId);
  assert.ok(!JSON.stringify(latest()).includes('base64'));
  assert.equal((await service.getSeparationLetter(db,branch,'exit')).signatureImage,result.signatureImage);
});
test('Head HR can sign a branch submission at approval without modifying its wording', async () => {
  const {db} = fixture();
  const pending = await service.changeSeparationLetter(db,branch,'exit',{confirmed:true,letter});
  assert.equal(pending.status,'PENDING');
  assert.equal(pending.signatureImage,null);
  const approved = await service.changeSeparationLetter(db,head,'exit',{confirmed:true,revision:pending.revision},true,null,signature);
  assert.equal(approved.status,'APPROVED');
  assert.equal(approved.letter.cause,letter.cause);
  assert.match(approved.signatureImage,/^data:image\/png;base64,/);
});

test('HR policy reference can be omitted while the offer clause remains required', async () => {
  const {db} = fixture();
  const draft = {...letter, cause: 'Established misconduct. redraft professionally.'};
  delete draft.policyReference;
  const pending = await service.changeSeparationLetter(db,branch,'exit',{confirmed:true,letter:draft});
  assert.equal(pending.letter.policyReference,'');
  assert.equal(pending.letter.cause,'Established misconduct.');
  const approved = await service.changeSeparationLetter(db,head,'exit',{confirmed:true,revision:pending.revision},true);
  assert.equal(approved.letter.policyReference,'');
  assert.equal(approved.letter.cause,'Established misconduct.');
});
test('drafting instruction alone cannot serve as the reason for separation', async () => {
  const {db} = fixture();
  await assert.rejects(service.changeSeparationLetter(db,head,'exit',{confirmed:true,letter:{...letter,cause:'Redraft professionally.'}}), {statusCode:400});
  await assert.rejects(service.changeSeparationLetter(db,head,'exit',{confirmed:true,letter:{...letter,offerReference:''}}), {statusCode:400});
});

test('private default signature applies at approval only for the verified Zermatt Head HR', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
  env.CHRIS_ZERMATT_HEAD_HR_SIGNATURE_JPEG = jpeg.toString('base64');
  try {
    const {db, attachments, latest} = fixture();
    db.user.findFirst = async ({where}) => {
      assert.equal(where.organization.slug, 'zermatt-liquor-limited');
      assert.equal(where.employee.employeeNumber, 'ZLL000043');
      assert.equal(where.employee.organizationId, 'org');
      return where.id === 'head' ? {id:'head',firstName:'Test',lastName:'Head'} : null;
    };
    const pending = await service.changeSeparationLetter(db,branch,'exit',{confirmed:true,letter});
    assert.equal(pending.signatureImage,null);
    assert.equal(attachments.size,0);
    assert.equal((await service.getSeparationLetter(db,branch,'exit')).defaultSignatureSignatory,null);
    const draft = await service.getSeparationLetter(db,head,'exit');
    assert.equal(draft.defaultSignatureSignatory,'Test Head');
    assert.equal(draft.signatureImage,null);
    const approved = await service.changeSeparationLetter(db,head,'exit',{confirmed:true,revision:pending.revision},true);
    assert.equal(approved.signatureImage,`data:image/jpeg;base64,${jpeg.toString('base64')}`);
    assert.equal(latest().newValue.signatureSource,'HEAD_HR_DEFAULT');
    assert.equal(attachments.size,1);
    for (const options of [{useDefaultSignature:false},{letter:{...letter,signatory:'Someone else'}}]) {
      const next = fixture();
      next.db.user.findFirst = db.user.findFirst;
      const result = await service.changeSeparationLetter(next.db,head,'exit',{confirmed:true,letter,...options});
      assert.equal(result.signatureImage,null);
    }
    const override = fixture();
    override.db.user.findFirst = db.user.findFirst;
    const custom = await service.changeSeparationLetter(override.db,head,'exit',{confirmed:true,letter},false,null,signature);
    assert.match(custom.signatureImage,/^data:image\/png/);
    assert.equal(override.latest().newValue.signatureSource,'UPLOAD');
    const other = fixture();
    other.db.user.findFirst = async () => null;
    assert.equal((await service.changeSeparationLetter(other.db,head,'exit',{confirmed:true,letter})).signatureImage,null);
  } finally { delete env.CHRIS_ZERMATT_HEAD_HR_SIGNATURE_JPEG; }
});

test('original Head HR explicitly signs an older approved unsigned letter without changing its contents', async () => {
  const {db, attachments, latest} = fixture();
  const unsigned = await service.changeSeparationLetter(db,head,'exit',{confirmed:true,letter});
  const original = JSON.parse(JSON.stringify(latest().newValue.letter));
  env.CHRIS_ZERMATT_HEAD_HR_SIGNATURE_JPEG = Buffer.from([0xff,0xd8,0xff,0]).toString('base64');
  db.user.findFirst = async ({where}) => where.id === 'head' ? {id:'head',firstName:'Test',lastName:'Head'} : null;
  try {
    const approved = await service.getSeparationLetter(db,head,'exit');
    assert.equal(approved.canAttachDefaultSignature,true);
    assert.equal((await service.getSeparationLetter(db,branch,'exit')).canAttachDefaultSignature,false);
    const action = { confirmed:true, revision:unsigned.revision, attachDefaultSignature:true };
    await assert.rejects(service.changeSeparationLetter(db,branch,'exit',action,true), {statusCode:403});
    await assert.rejects(service.changeSeparationLetter(db,head,'exit',{...action,revision:'stale'},true), {statusCode:409});
    await assert.rejects(service.changeSeparationLetter(db,head,'exit',{...action,letter:{...letter,cause:'changed'}},true), {statusCode:400});
    assert.equal(attachments.size,0);
    const corrected = await service.changeSeparationLetter(db,head,'exit',action,true);
    assert.equal(corrected.status,'APPROVED');
    assert.equal(corrected.canAttachDefaultSignature,false);
    assert.deepEqual(JSON.parse(JSON.stringify(corrected.letter)),original);
    assert.equal(latest().newValue.signatureCorrectionOf,unsigned.revision);
    assert.ok(latest().newValue.originalApprovalAt);
    assert.match(corrected.signatureImage,/^data:image\/jpeg;base64,/);
    assert.equal((await service.getSeparationLetter(db,head,'exit')).signatureImage,corrected.signatureImage);
    await assert.rejects(service.changeSeparationLetter(db,head,'exit',action,true), {statusCode:409});
    assert.equal(attachments.size,1);
  } finally { delete env.CHRIS_ZERMATT_HEAD_HR_SIGNATURE_JPEG; }
});

test('Job Abandonment gets the same Head HR default on approval and on authorized correction of an unsigned letter', async () => {
  const job = {...letter, type:'JOB_ABANDONMENT', heading:'Termination of Employment for Job Abandonment'};
  const direct = fixture('JOB_ABANDONMENT');
  const legacy = fixture('JOB_ABANDONMENT');
  const original = await service.changeSeparationLetter(legacy.db,head,'exit',{confirmed:true,letter:job});
  assert.equal(original.signatureImage,null);
  env.CHRIS_ZERMATT_HEAD_HR_SIGNATURE_JPEG = Buffer.from([0xff,0xd8,0xff,0]).toString('base64');
  try {
    for (const f of [direct,legacy]) {
      f.db.user.findFirst = async ({where}) => where.id === 'head' ? {id:'head',firstName:'Test',lastName:'Head'} : null;
    }
    const pending = await service.changeSeparationLetter(direct.db,branch,'exit',{confirmed:true,letter:job});
    assert.equal(pending.signatureImage,null);
    const reviewer = await service.getSeparationLetter(direct.db,head,'exit');
    assert.equal(reviewer.defaultSignatureSignatory,'Test Head');
    const approved = await service.changeSeparationLetter(direct.db,head,'exit',{confirmed:true,revision:pending.revision},true);
    assert.match(approved.signatureImage,/^data:image\/jpeg;base64,/);
    assert.equal(direct.latest().newValue.signatureSource,'HEAD_HR_DEFAULT');
    assert.equal((await service.getSeparationLetter(legacy.db,head,'exit')).canAttachDefaultSignature,true);
    assert.equal((await service.getSeparationLetter(legacy.db,branch,'exit')).canAttachDefaultSignature,false);
    const corrected = await service.changeSeparationLetter(legacy.db,head,'exit',{confirmed:true,revision:original.revision,attachDefaultSignature:true},true);
    assert.match(corrected.signatureImage,/^data:image\/jpeg;base64,/);
    assert.equal(corrected.letter.type,'JOB_ABANDONMENT');
    assert.equal(corrected.letter.cause,job.cause);
  } finally { delete env.CHRIS_ZERMATT_HEAD_HR_SIGNATURE_JPEG; }
});
