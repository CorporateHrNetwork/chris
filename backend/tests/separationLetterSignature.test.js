const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const moduleStub = { exports: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/services/separationLetterApprovalService.js'), 'utf8'), {
  require: id => id === 'node:crypto' ? require(id) : {
    hasHeadHrRole: req => req.auth.roles?.includes('HEAD_HR'),
    isBranchHr: req => req.auth.roles?.includes('BRANCH_HR'),
    assertEmployeeNumberAccess: async ({req}) => { if (req.auth.organizationId !== 'org') throw new Error('Out of scope'); },
  }, module: moduleStub, Buffer, Date,
});
const service = moduleStub.exports;
const head = { auth: { organizationId: 'org', userId: 'head', roles: ['HEAD_HR'] } };
const branch = { auth: { organizationId: 'org', userId: 'branch', roles: ['BRANCH_HR'] } };
const letter = { type: 'TERMINATION', heading: 'Termination With Cause', issueDate: '2026-12-27', cause: 'Established misconduct', policyReference: 'Section 10.2', offerReference: 'Clause 5', decision: 'Termination with effect from 15 December 2026.', signatory: 'Test Head', title: 'Head of HR' };
const signature = { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]), originalname: 'test.png' };
function fixture() {
  let latest = null;
  const attachments = new Map();
  const db = {
    $transaction: async cb => cb(db),
    employeeExitProcess: { findFirst: async ({where}) => where.organizationId === 'org' && where.id === 'exit' ? { id: 'exit', employeeId: 'emp', employee: {employeeNumber: 'E1'}, lastWorkingDay: new Date('2026-12-15'), exitType: 'TERMINATION', terminationReasonClass: 'MISCONDUCT' } : null },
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
