import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePolicy } from '../../.common-engine/src/policy.ts';
import {
  docker,
  edit,
  Snapshot,
  validate,
} from '../../.common-engine/src/workspace.ts';

const base = '67426010dd05145aa88be95ce81549cd21f83284';
const policy = parsePolicy(readFileSync('.github/ai-development.json', 'utf8'));
const work = new Snapshot('https://github.com/han41858/agentopia.git', '');
try {
  work.initialize(base);
  work.fetch('main');
  work.checkout(base);
  const path = 'README.md';
  const before = readFileSync(join(work.dir, path), 'utf8');
  const after = before.replace(
    '검증 명령과 Vercel 설정',
    '검증 명령, 자동 개발 운영, Vercel 설정',
  );
  assert.notEqual(before, after);
  const edits = edit(work.dir, [{ path, before, after }], policy);
  const runner = (...args) => {
    const stage = args[2];
    console.log('Start', stage.name);
    const result = docker(...args);
    console.log('Result', stage.name, result.ok, result.ms, result.diagnosis);
    return result;
  };
  const validated = work.withBaseline(base, (directory) =>
    validate(work.dir, edits, policy, runner, directory),
  );
  console.log('Create tree');
  const tree = work.tree(validated);
  assert.match(work.diff(base, tree), /자동 개발 운영/);
  assert.match(
    work.commit(tree, [base], 'README validation reproduction'),
    /^[a-f0-9]{40}$/,
  );
  console.log('Validation and local Git tree passed');
} finally {
  work.dispose();
}
