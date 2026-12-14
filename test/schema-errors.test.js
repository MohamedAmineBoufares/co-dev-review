import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { suggestRubrics } from '../src/rubrics.js';

// Schema rejections happen in the SDK before the handler runs, so they never reach the trace. The
// message is the only thing the agent gets: each one must say how to fix the call.
test('schema errors tell the agent how to fix the call', { timeout: 20000 }, async t => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../src/server.js', import.meta.url))], env: { ...process.env, CO_DEV_TRACE: 'off' }, stderr: 'pipe' });
  const client = new Client({ name: 'schema-errors-test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport);
  const call = async (name, args) => {
    try { return (await client.callTool({ name, arguments: args })).content[0].text; }
    catch (error) { return error.message; }
  };
  assert.match(await call('review_work', {}), /step must be one of read, read_file, find, .*\. Start with step=read/);
  assert.match(await call('review_work', { request: { step: 'diff' } }), /step must be one of read, read_file, .*publish\. Start with step=read/);
  const approve = await call('review_work', { request: { step: 'approve', draftId: '1a2b3c4d', selectedIds: ['all'], userWords: 'approve all' } });
  assert.match(await call('review_work', { step: 'view_draft', draftId: 'xyz' }), /first 8 characters are enough/);
  assert.match(approve, /"all" is not an id/);
  assert.match(await call('review_sonar', { target: { provider: 'gitlab', number: 1 }, lines: 'L40-90' }), /lines must look like "120-220"/);
  assert.match(await call('plan_ticket_tasks', { request: { step: 'read', ticketId: 'ticket 42' } }), /Ticket ids look like 42 \(Azure\), PROJ-123/);
  assert.match(await call('review_work', { request: { step: 'read_file', target: { provider: 'gitlab', number: 1 }, ref: 'abc' } }), /Give path for one file, paths for up to 20, or hunks/);
  // The call an agent made for a clean review: an invented field and the four required ones missing.
  const clean = await call('review_work', { request: { step: 'prepare_comments', target: { provider: 'gitlab', number: 1471 }, language: 'fr', comments: [] } });
  assert.match(clean, /Unrecognized key\(s\) in object: 'comments'/);
  assert.match(clean, /items is required: .*For a clean review send one general comment/);
  assert.match(clean, /coverage is required: one \{ hunks, verdict \} claim per hunk id/);
  assert.match(clean, /rubricsApplied is required: copy read\.rubrics\.requiredSkills/);
  // What models actually send: the arguments as a JSON string, null for "not given", a URL for the target, a range typed wrong.
  const lenient = await call('review_work', { request: JSON.stringify({ step: 'read_file', target: 'https://gitlab.example.com/group/app/-/merge_requests/12', ref: null, lines: 'L1' }) });
  assert.match(lenient, /^Invalid arguments for step=read_file: lines: lines must look like/, 'only the real mistake is reported');
  const { tools } = await client.listTools();
  const steps = tools.find(x => x.name === 'review_work').inputSchema.properties.step.enum;
  assert.equal(JSON.stringify(tools).includes('anyOf'), false, 'no unions in the published schema: Gemini-based clients reject them');
  assert.ok(!['checkout', 'checks', 'tests', 'verify'].some(step => steps.includes(step)), 'review_work is remote-only: no step checks out, installs or runs code');
});

test('read offers the flat skill list prepare_comments wants back', () => {
  const { requiredSkills, rubrics } = suggestRubrics(['src/App.tsx', 'src/util.ts', 'src/auth/login.ts']);
  assert.deepEqual(requiredSkills, [...new Set(rubrics.map(r => r.skill))]);
  assert.equal(new Set(requiredSkills).size, requiredSkills.length, 'no duplicates even though react-ts and typescript route to the same skill');
  assert.ok(requiredSkills.includes('review-security'));
});
