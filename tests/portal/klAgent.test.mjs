// The Kinetic agent portal's words and checks (docs/KINETIC_PORTAL_RULES.md, Agent portal). Plain assertions, made-up data. Run: node tests/portal/run.mjs
import assert from 'node:assert/strict';
import { agentFileProblem, answerSign, boxNo, boxState, cleanNo,  freeText, moveLabel, moveProblem, movesToRedo, needsEir, openMonths, releaseSign, soaSign, storedName } from '../../src/pages/kinetic/portal/agent/agentWords.ts';

import { callState, copyGoes, tdrMailLink } from '../../src/pages/kinetic/klTdr.ts';

const now = new Date('2026-12-26T12:00:00').getTime();
const move = { no: 'DEMU 100001 1', event: 'gate_out_port', date: '2026-12-26', time: '10:00', depot: '', condition: '', note: '' };
// rule 4: the EIR with every gate move, photos with damage
assert.equal(moveProblem(move, true, 0, now), null);
for (const event of ['gate_out_port', 'gate_in_port', 'gate_out_depot', 'gate_in_depot']) { assert.ok(needsEir(event)); assert.match(moveProblem({ ...move, event, depot: 'Demo Depot' }, false, 0, now), /EIR/); }
assert.equal(moveProblem({ ...move, event: 'discharge' }, false, 0, now), null);
assert.match(moveProblem({ ...move, event: 'gate_in_depot', depot: 'Demo Depot', condition: 'damaged' }, true, 0, now), /photos/);
assert.match(moveProblem({ ...move, event: 'survey_damaged' }, false, 0, now), /photos/); assert.equal(moveProblem({ ...move, event: 'survey_damaged' }, false, 1, now), null);
assert.match(moveProblem({ ...move, event: 'gate_in_depot' }, true, 0, now), /depot/); assert.match(moveProblem({ ...move, time: '13:00' }, true, 0, now), /future/); assert.ok(moveProblem({ ...move, event: '' }, true, 0, now));
assert.equal(cleanNo(move.no), 'DEMU1000011'); assert.equal(boxNo('DEMU1000011'), 'DEMU 100001 1');
assert.equal(agentFileProblem({ name: 'e.pdf', type: 'application/pdf', size: 9 }), null); assert.ok(agentFileProblem({ name: 'e.pdf', type: 'application/pdf', size: 9 }, true));
assert.ok(agentFileProblem({ name: 'e.xlsx', type: 'application/vnd.ms-excel', size: 9 })); assert.ok(agentFileProblem({ name: 'e.pdf', type: 'application/pdf', size: 11 * 1024 * 1024 })); assert.ok(agentFileProblem({ name: 'e.pdf', type: 'application/pdf', size: 0 }));
// rule 7: only the sign, never a reason
assert.equal(releaseSign('Hold').label, 'Hold'); assert.equal(releaseSign('Release').label, 'Release'); assert.equal(releaseSign('Original').label, 'Release against original BL'); assert.equal(releaseSign(null), null);
// words, from our code or as the word itself
assert.equal(boxState('full_out').label, 'With consignee'); assert.equal(boxState('With consignee').tone, 'blue'); assert.equal(boxState(null).label, 'Not known yet'); assert.equal(boxState('some_new_state').label, 'Some new state');
assert.equal(moveLabel('gate_out_port'), 'Gate out full (to consignee)'); assert.equal(moveLabel(null), '');
assert.equal(freeText(5).text, '5 days left'); assert.equal(freeText(0).text, 'Last free day today'); assert.equal(freeText(-1).text, '1 day over free time'); assert.equal(freeText(null), null);
for (const s of ['Accepted', 'Approved']) assert.equal(answerSign(s).label, 'Accepted'); for (const s of ['Not accepted', 'Rejected']) assert.equal(answerSign(s).label, 'Not accepted'); assert.equal(answerSign('Waiting').label, 'With Kinetic');
assert.equal(soaSign('Changed').label, 'Corrected by Kinetic');
// rule 5: a month we decided is final, one still waiting can be replaced, none that has not begun
const months = openMonths('2026-02-03', [{ month: '2026-01-01', status: 'Changed' }, { month: '2025-12-01', status: 'Waiting' }]);
assert.equal(months[0], '2026-02-01'); assert.equal(months[1], '2025-12-01'); assert.equal(months.length, 11); assert.equal(months.at(-1), '2025-03-01');
// a move not accepted goes away once it is sent again, or after 30 days
const m = (no, status, sent_at) => ({ no, event: 'discharge', status, sent_at });
assert.deepEqual(movesToRedo([m('A', 'Not accepted', '2026-12-20'), m('B', 'Not accepted', '2026-12-20'), m('B', 'Waiting', '2026-12-21'), m('C', 'Not accepted', '2026-10-01')], now).map((x) => x.no), ['A']);
// the database takes only a plain name with the right ending
assert.equal(storedName({ name: 'EIR (1) ü.PDF', type: 'application/pdf' }), 'EIR__1___.pdf'); assert.equal(storedName({ name: 'photo', type: 'image/jpeg' }), 'photo.jpg');
// rule 6: the TDR goes, the copy of a BL that is not paid waits
const bl = (bl_no, x = {}) => ({ booking_id: 'b', ref: 'DEMO/1', bl_id: bl_no, bl_no, bl_status: 'Issued', boxes: 1, box_text: '1X20GP', ...x });
assert.equal(copyGoes(bl('B1')), true); assert.equal(copyGoes(bl('B1', { held: true })), false); assert.equal(copyGoes(bl('B1', { amending: true })), false); assert.equal(copyGoes(bl('B1', { bl_status: 'Draft' })), false);
const mail = (bls) => decodeURIComponent(tdrMailLink({ vessel: 'DEMO STAR', bls }, 'a@example.com', 'portal.example.com', (d) => d));
assert.match(mail([bl('B1'), bl('B2', { held: true })]), /The TDR and the BL copies are on the portal.*\s+The BL copy of B2 follows\./); assert.match(mail([bl('B2', { held: true })]), /The TDR is on the portal/); assert.doesNotMatch(mail([bl('B1')]), /follows/);
assert.equal(callState({ sent: {}, changed: true }), 'changed');
console.log('klAgent: all checks passed');
