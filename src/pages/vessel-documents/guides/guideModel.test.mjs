import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accessFrom, canEditGuides, canOpenFolder, departmentsLanding, departmentsToShow,
  guidesInFolder, searchGuides, cleanBody, guidePaths,
} from './guideModel.js';

const member = (tier, dept, override = null) => ({ permission_tier: tier, permission_tier_override: override, department_id: dept });
const captain = accessFrom(member('COMMAND', null), 'u1');
const chiefStew = accessFrom(member('CHIEF', 'int'), 'u2');
const hod = accessFrom(member('HOD', 'int'), 'u3');
const stew = accessFrom(member('CREW', 'int'), 'u4');
const own = 'virt:crew:active:u4';

test('crew cannot open ship’s papers or other people’s records, even by link', () => {
  for (const id of ['virt:vessel', 'virt:people', 'virt:hor', 'virt:hor:2026-5', 'virt:templates', 'virt:crew',
    'virt:crew:active', 'virt:crew:active:u1', 'virt:crew:active:u44', 'b7e1c0a9-4f5d-4c2e-8a6f-3d1907e25ab4', 'virt:depts:deck']) {
    assert.equal(canOpenFolder(id, stew), false, id);
    assert.equal(canOpenFolder(id, hod), false, `hod ${id}`);
  }
  for (const id of [null, own, `${own}:certificates`, 'virt:depts', 'virt:depts:int', 'virt:depts:all']) {
    assert.equal(canOpenFolder(id, stew), true, String(id));
  }
});

test('nothing but the front page opens before access is known', () => {
  assert.equal(canOpenFolder('virt:vessel', null), false);
  assert.equal(canOpenFolder(own, accessFrom(null, null)), false);
});

test('seniors keep the ship’s papers; a chief stays out of other departments', () => {
  assert.equal(canOpenFolder('virt:hor', chiefStew), true);
  assert.equal(canOpenFolder('virt:depts:deck', chiefStew), false);
  assert.equal(canOpenFolder('virt:depts:deck', captain), true);
});

test('editing follows the database rule', () => {
  assert.equal(canEditGuides(captain, null), true);
  assert.equal(canEditGuides(chiefStew, 'int'), true);
  assert.equal(canEditGuides(hod, 'int'), true);
  assert.equal(canEditGuides(chiefStew, 'deck'), false);
  assert.equal(canEditGuides(chiefStew, null), false);
  assert.equal(canEditGuides(stew, 'int'), false);
  assert.equal(canEditGuides(accessFrom(member('CHIEF', 'int', 'CREW')), 'int'), false);
  assert.equal(canEditGuides(accessFrom(member('CREW', 'int', 'HOD')), 'int'), true);
});

test('departments opens on your own team', () => {
  assert.equal(departmentsLanding(stew), 'virt:depts:int');
  assert.equal(departmentsLanding(captain), 'virt:depts');
  assert.equal(departmentsLanding(accessFrom(member('CREW', null))), 'virt:depts:all');
});

const guides = [
  { id: 1, title: 'Turndown', department_id: 'int', body: { steps: [{ text: 'Close the curtains' }] } },
  { id: 2, title: 'Crew mess rules', department_id: 'int', shared_with_all: true, body: {} },
  { id: 3, title: 'Handbook', department_id: null, body: null },
  { id: 4, title: 'Tender', department_id: 'deck', body: { products: ['Fresh water'] } },
];

test('a shared guide shows in its department and in All crew', () => {
  assert.deepEqual(guidesInFolder(guides, 'int').map((g) => g.id), [2, 1]);
  assert.deepEqual(guidesInFolder(guides, 'all').map((g) => g.id), [2, 3]);
});

test('Command sees departments with crew or guides, crew see their own', () => {
  const departments = [{ id: 'int' }, { id: 'deck' }, { id: 'eng' }, { id: 'spa' }];
  assert.deepEqual(departmentsToShow({ departments, guides, staffedIds: ['eng'], access: captain }).map((d) => d.id), ['int', 'deck', 'eng']);
  assert.deepEqual(departmentsToShow({ departments, guides, staffedIds: ['eng'], access: stew }).map((d) => d.id), ['int']);
});

test('search looks inside the guide', () => {
  assert.deepEqual(searchGuides(guides, 'CURTAINS close').map((g) => g.id), [1]);
  assert.deepEqual(searchGuides(guides, 'fresh').map((g) => g.id), [4]);
  assert.equal(searchGuides(guides, '  ').length, 4);
});

test('bodies survive missing or odd data', () => {
  assert.deepEqual(cleanBody(null), { steps: [], products: [], warning: '' });
  assert.deepEqual(cleanBody({ steps: [{ text: ' ' }, { text: 'Go' }], products: ['', 'Vinegar '] }),
    { steps: [{ id: 's2', text: 'Go', photo_path: null }], products: ['Vinegar'], warning: '' });
  assert.deepEqual(guidePaths({ file_path: 'a', body: { steps: [{ photo_path: 'b' }] } }), ['a', 'b']);
});
