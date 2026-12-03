import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { makeForges, makeQuests, repositoryRegion } from './model.ts';
import type { Comment, Issue, Pull, Run } from './model.ts';

// Captured while review was being retried, before the retry had a reviewer entry.
const { issue, pull, run, comment } = JSON.parse(
  readFileSync(
    new URL('./fixtures/money-flow-198-review-retry.json', import.meta.url),
    'utf8',
  ),
) as { issue: Issue; pull: Pull; run: Run; comment: Comment };

test('Money Flow review retry keeps the prior developer resting on the issue and PR', () => {
  const region = repositoryRegion('han41858/money-flow');
  const links = new Map();
  const quests = makeQuests(
    region,
    [issue],
    [pull],
    [run],
    [comment],
    links,
    [],
  );
  const [quest] = quests;
  const [forge] = makeForges(region, [pull], [run], links, quests);

  assert.equal(quest.stage, 'reviewing');
  assert.equal(quest.workPull, pull.number);
  const developer = { agent: 'codex', roles: ['develop'] };
  assert.deepEqual(quest.adventurers, [developer]);
  assert.deepEqual(forge.adventurers, [developer]);
});
