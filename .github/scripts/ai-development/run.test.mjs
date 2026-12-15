import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CheckUnavailable, prepublish } from './prepublish-check.mjs';

const recoveryCases = {
  development: [
    'duplicate',
    'sequence-dispatch',
    'output-recovery',
    'timeout-recovery',
    'timeout-stop',
    'output-exhausted',
    'development-human',
    'issue-title-fallback',
    'stale-edit',
    'repeated-stale-edit',
    'blocked-edit',
    'first-guard',
    'initial-stop',
    'publisher-auth',
    'merged-resume',
    'prepublish-repair',
    'prepublish-limit',
    'prepublish-unavailable',
  ],
  publication: [
    'journal-before-write',
    'journal-after-write',
    'pr-service-before',
    'pr-service-after',
    'review-service-before',
    'review-service-after',
    'review-service-delayed',
    'review-service-late-visible',
    'review-service-drift',
    'legacy-rejection',
    'journal-unavailable',
    'journal-conflicting',
    'interrupted-development',
    'resume-before-pr',
    'interrupted-review-record',
    'interrupted-visible-review',
    'interrupted-review',
    'interrupted-commit',
    'interrupted-created-pr',
    'interrupted-before-commit',
    'interrupted-before-pr',
  ],
  'review and CI': [
    'pre-review-build-failure',
    'pre-review-ui-failure',
    'pre-review-format-repair',
    'pre-review-repair-limit',
    'pre-review-cancelled',
    'review-revision',
    'review-revision-delayed-pr',
    'review-limit',
    'review-no-change',
    'review-human',
    'claude-label',
    'both-developer-labels',
    'lower-priority-label-event',
    'developer-priority-changed',
    'completion-dispatch',
    'blocked-ci',
    'blocked-ci-drift',
    'ci-repair',
    'ci-format-repair',
    'post-ci-review',
    'post-ci-limit',
    'during-review',
  ],
  'manual CI repair': [
    'manual-ci-success',
    'manual-ci-pre-review',
    'manual-ci-passing',
    'manual-ci-passes-before-reservation',
    'manual-ci-stale-attempt',
    'manual-ci-base-shift',
    'manual-ci-stop',
    'manual-ci-closed-pr',
    'manual-ci-closed-issue',
    'manual-ci-manual-head',
    'manual-ci-read-only',
  ],
  'base and branch recovery': [
    'before',
    'after',
    'restart-limit',
    'update-limit',
    'manual-head',
    'upstream-head',
    'upstream-extra',
    'merge-conflict',
    'adjacent-line',
    'edited-issue',
    'edited-pr',
  ],
};

for (const [group, cases] of Object.entries(recoveryCases)) {
  for (const testCase of cases) registerRecoveryCase(group, testCase);
}

function registerRecoveryCase(group, testCase) {
  test(`issue recovery: ${group}: ${testCase}`, async (t) => {
    const originalTimeout = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) =>
      originalTimeout(callback, delay === 30_000 ? 0 : delay, ...args),
    );
    const delayedPull = testCase === 'review-revision-delayed-pr';
    const scenario = delayedPull ? 'review-revision' : testCase;
    const manualCi = scenario.startsWith('manual-ci-');
    const manualCiBaseShift = scenario === 'manual-ci-base-shift';
    const manualCiRun = manualCiBaseShift ? 51 : 1;
    const root = mkdtempSync(join(tmpdir(), 'agentopia-smoke-'));
    const cwd = process.cwd();
    t.after(() => {
      process.chdir(cwd);
      rmSync(root, { recursive: true, force: true });
    });
    const remote = join(root, 'remote');
    const client = join(root, 'client');
    const git = (cwd, ...args) =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Mock',
          GIT_AUTHOR_EMAIL: 'mock@example.org',
          GIT_COMMITTER_NAME: 'Mock',
          GIT_COMMITTER_EMAIL: 'mock@example.org',
        },
      }).trim();
    mkdirSync(remote);
    git(remote, 'init', '-b', 'main');
    writeFileSync(join(remote, 'README.md'), '# Test\n');
    writeFileSync(join(remote, 'AGENTS.md'), '# Instructions\n');
    git(remote, 'add', '.');
    git(remote, 'commit', '-m', 'Base');
    let base = git(remote, 'rev-parse', 'HEAD');
    let advances = 0;
    let staleRead = false;
    function advance() {
      git(remote, 'switch', 'main');
      advances++;
      writeFileSync(
        join(
          remote,
          ['merge-conflict', 'adjacent-line'].includes(scenario)
            ? 'README.md'
            : 'AGENTS.md',
        ),
        scenario === 'adjacent-line'
          ? '# Test\nConcurrent addition\n=======\n'
          : 'Updated base ' + advances,
      );
      git(remote, 'add', '.');
      git(remote, 'commit', '-m', 'Concurrent work');
      base = git(remote, 'rev-parse', 'HEAD');
    }
    git(root, 'clone', remote, client);
    process.chdir(client);

    const event = join(root, 'event.json');
    const repository = 'han41858/agentopia';
    writeFileSync(
      event,
      JSON.stringify({
        repository: { full_name: repository },
        sender: { login: 'tester' },
      }),
    );
    const stepOutput = join(root, 'step-output');
    writeFileSync(stepOutput, '');
    const stepSummary = join(root, 'step-summary');
    writeFileSync(stepSummary, '');
    Object.assign(process.env, {
      GITHUB_OUTPUT: stepOutput,
      GITHUB_STEP_SUMMARY: stepSummary,
      GITHUB_EVENT_PATH: event,
      GITHUB_REPOSITORY: repository,
      GITHUB_REF: 'refs/heads/main',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_RUN_ID: '1',
      GITHUB_RUN_ATTEMPT: '1',
      AI_ISSUE: '15',
      GH_TOKEN: 'mock-actions',
      AI_AUTOMATION_TOKEN: 'mock-publisher',
      OPENAI_API_KEY: 'mock',
      ANTHROPIC_API_KEY: 'mock',
      AI_CODEX_MODEL: 'mock',
      AI_CLAUDE_MODEL: 'mock',
    });

    if (scenario === 'sequence-dispatch') {
      writeFileSync(
        event,
        JSON.stringify({
          repository: { full_name: repository },
          sender: { login: 'github-actions[bot]' },
          inputs: { sequence_parent: '10' },
        }),
      );
    }
    const developerChanged = scenario === 'developer-priority-changed';
    const claudeDeveloper = scenario === 'claude-label' || developerChanged;
    const lowerPriorityEvent = scenario === 'lower-priority-label-event';
    const bothLabels =
      scenario === 'both-developer-labels' || lowerPriorityEvent;
    const branch = claudeDeveloper ? 'ai/issue-15-claude' : 'ai/issue-15-codex';
    if (claudeDeveloper || bothLabels) {
      process.env.GITHUB_EVENT_NAME = 'issues';
      writeFileSync(
        event,
        JSON.stringify({
          repository: { full_name: repository },
          sender: { login: 'tester' },
          action: 'labeled',
          label: {
            name:
              claudeDeveloper || lowerPriorityEvent
                ? 'ai:develop:claude'
                : 'ai:develop',
          },
          issue: { number: 15 },
        }),
      );
    }
    const prefix = '/repos/' + repository;
    const states = [];
    let issueBody = 'Update README.';
    let interrupted = false;
    let manualDiagnosticRead = false;
    let resumed = false;
    let last,
      reviewCalls = 0,
      creations = 0;
    const saved = () =>
      JSON.parse(
        Buffer.from(last.match(/agentopia-ai-state:([^ ]+)/)[1], 'base64'),
      );
    const eventTypes = () =>
      [...last.matchAll(/<!-- event:[a-f0-9]{24}:([a-z_]+) -->/g)].map(
        ([, type]) => type,
      );
    let head,
      pr,
      developmentCalls = 0,
      commits = 0,
      postedReview,
      reviews = 0,
      blocked = scenario === 'initial-stop';
    if (scenario.startsWith('timeout-')) {
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      t.mock.method(AbortSignal, 'timeout', (ms) =>
        ms === 180_000 && developmentCalls === 0
          ? AbortSignal.abort(new DOMException('timed out', 'TimeoutError'))
          : timeout(ms),
      );
    }
    const checks = [];
    const typeError =
      "e2e/layout.spec.ts:7 타입 검사 — TS2339: Property 'remove' does not exist on type 'Node'.";
    t.mock.method(prepublish, 'createChecker', () => ({
      async check(input) {
        checks.push(input);
        if (scenario === 'prepublish-unavailable')
          throw new CheckUnavailable(
            '격리 검사 컨테이너를 실행하지 못했습니다.',
          );
        return scenario === 'prepublish-limit' ||
          (scenario === 'prepublish-repair' && checks.length === 1)
          ? {
              ok: false,
              durationMs: 4_200,
              summary: '타입 검사',
              headline: typeError,
              diagnostic: typeError,
            }
          : {
              ok: true,
              durationMs: 61_000,
              summary: '타입 검사·UI 테스트 3개',
            };
      },
    }));
    let journalPosts = 0;
    let prPosts = 0;
    let reviewPosts = 0;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      const { hostname, pathname, searchParams } = new URL(url);
      const body = options.body && JSON.parse(options.body);
      const openai = hostname === 'api.openai.com';
      const anthropic = hostname === 'api.anthropic.com';
      function modelResponse(result) {
        const text = JSON.stringify(result);
        return Response.json(
          openai
            ? {
                status: 'completed',
                output: [{ content: [{ type: 'output_text', text }] }],
              }
            : { stop_reason: 'end_turn', content: [{ type: 'text', text }] },
        );
      }
      if (claudeDeveloper ? anthropic : openai) {
        developmentCalls++;
        if (scenario.startsWith('timeout-') && developmentCalls === 1) {
          blocked = scenario === 'timeout-stop';
          options.signal.throwIfAborted();
          assert.fail('expected provider timeout');
        }
        if (
          scenario === 'output-exhausted' ||
          (scenario === 'output-recovery' && developmentCalls === 1)
        )
          return Response.json({
            status: 'incomplete',
            incomplete_details: { reason: 'max_output_tokens' },
            output: [
              {
                content: [
                  {
                    type: 'output_text',
                    text: '{"status":"completed","edits":[{"path":"src/main.tsx","before":"a","after":"b"},{"path":"../secret","before":"a"},{"path":"e2e/settings.spec.ts","bef',
                  },
                ],
              },
            ],
          });

        if (scenario === 'development-human') {
          const context = JSON.parse(body.input[1].content);
          if (!resumed) {
            assert.equal(context.developmentNote, undefined);
            return modelResponse({
              status: 'needs_human',
              title: '',
              edits: [],
              summary: '테스트 위치를 확인해 주세요.',
            });
          }
          assert.equal(
            context.previousDevelopmentBlocker,
            '테스트 위치를 확인해 주세요.',
          );
          assert.equal(context.developmentNote, '관련 테스트 위치');
        }
        if (scenario === 'interrupted-development' && !resumed)
          throw Error('connection lost');
        if (
          (scenario === 'before' && developmentCalls === 1) ||
          (scenario === 'restart-limit' && !resumed)
        )
          advance();
        if (scenario === 'before' && developmentCalls === 2)
          assert.match(body.input[0].content, /Updated base 1/);
        const edits = commits
          ? []
          : [{ path: 'README.md', before: 'Test', after: 'Updated' }];
        if (
          commits &&
          [
            'legacy-rejection',
            'review-limit',
            'review-revision',
            'review-no-change',
            'blocked-ci-drift',
          ].includes(scenario)
        ) {
          assert.match(JSON.parse(body.input[1].content).priorReview, /결함/);
          assert.equal(saved().recovery.reviewRevisions, commits);
          if (scenario !== 'review-no-change')
            edits.push({
              path: 'README.md',
              before: commits === 1 ? 'Updated' : 'Revision1',
              after: 'Revision' + commits,
            });
        }
        if (commits && scenario.startsWith('pre-review-')) {
          const expected =
            scenario === 'pre-review-ui-failure'
              ? /e2e\/layout.spec.ts:42 locator/
              : /src\/main.tsx:42 Property/;
          const { failedCI } = JSON.parse(body.input[1].content);
          assert.match(failedCI, expected);
          if (scenario === 'pre-review-ui-failure')
            assert.ok(
              failedCI.endsWith(
                'Expected: 407.75\nReceived: 69.59\n측정 첨부 「배치」: {"width":69.59}',
              ),
            );
          assert.equal(saved().recovery.preReviewRepairs, 1);
          assert.equal(saved().recovery.ciRepairs, undefined);
          assert.equal(saved().recovery.reviewRevisions, undefined);
          assert.equal(reviewCalls, 0);
          edits.push({
            path: 'README.md',
            before: 'Updated',
            after: 'Revision1',
          });
        }
        if (commits && manualCi) {
          const context = JSON.parse(body.input[1].content);
          assert.match(context.failedCI, /src\/main.tsx:42 Property/);
          assert.equal(context.developmentNote, '재현 조건');
          assert.equal(saved().recovery.pending, 'development');
          assert.equal(
            saved().recovery.manualCiRepair.ciAttempt,
            `${manualCiRun}/1`,
          );
          edits.push({
            path: 'README.md',
            before: 'Updated',
            after: 'Revision1',
          });
        }
        if (commits && scenario === 'ci-repair') {
          assert.match(JSON.parse(body.input[1].content).failedCI, /locator/);
          assert.equal(saved().recovery.ciRepairs, 1);
          edits.push({
            path: 'README.md',
            before: 'Updated',
            after: 'Revision1',
          });
        }
        if (commits && scenario.startsWith('post-ci-')) {
          const context = JSON.parse(body.input[1].content);
          if (commits === 3) assert.match(context.failedCI, /locator/);
          else assert.match(context.priorReview, /결함/);
          edits.push({
            path: 'README.md',
            before: commits === 1 ? 'Updated' : 'Revision' + (commits - 1),
            after: 'Revision' + commits,
          });
        }
        if (scenario.startsWith('prepublish-') && developmentCalls > 1) {
          // The diagnostic returns to the same conversation before anything is published.
          assert.match(
            body.input.at(-1).content,
            /게시 전 격리 검사\(타입 검사\)/,
          );
          assert.match(body.input.at(-1).content, /TS2339/);
          assert.equal(commits, 0);
        }
        if (scenario === 'blocked-edit')
          edits[0].path = '.github/workflows/ci.yml';
        if (
          (scenario === 'stale-edit' && developmentCalls === 1) ||
          scenario === 'repeated-stale-edit'
        )
          edits[0].before = 'absent source';
        if (scenario.includes('stale-edit') && developmentCalls === 2) {
          assert.match(body.input.at(-1).content, /README.md.*원문/);
          assert.equal(commits, 0);
          assert.equal(creations, 0);
        }
        return modelResponse({
          status: 'completed',
          title:
            scenario === 'issue-title-fallback'
              ? ':art: 팝업 수정'
              : '📝 문서: 예제 수정',
          summary: '문서를 수정했습니다.',
          edits,
        });
      }
      if (claudeDeveloper ? openai : anthropic) {
        reviewCalls++;
        if (scenario.startsWith('post-ci-')) {
          const context = JSON.parse(body.messages[0].content);
          assert.equal(context.reviewHead, head);
          assert.equal(context.failedCI, undefined);
        }
        if (scenario === 'interrupted-review' && !resumed)
          throw Error('connection lost');
        if (
          (scenario === 'during-review' && reviewCalls === 1) ||
          (scenario === 'update-limit' && !resumed)
        )
          advance();
        if (scenario === 'review-human' && resumed)
          assert.equal(
            JSON.parse(body.messages[0].content).reproductionNote,
            '모바일 재현 조건',
          );
        if (scenario === 'review-human' && resumed)
          assert.match(
            JSON.parse(body.messages[0].content).unresolvedReview,
            /기준을 확인/,
          );
        if (scenario === 'review-human' && !resumed)
          return modelResponse({
            status: 'needs_human',
            summary: '기준을 확인해 주세요.',
            findings: [],
          });
        if (
          (scenario.startsWith('post-ci-') &&
            (reviewCalls <= 2 ||
              reviewCalls === 4 ||
              (reviewCalls === 5 && scenario === 'post-ci-limit'))) ||
          (scenario === 'blocked-ci-drift' && reviewCalls === 2) ||
          scenario === 'review-limit' ||
          (reviewCalls === 1 &&
            [
              'legacy-rejection',
              'review-revision',
              'review-no-change',
            ].includes(scenario))
        )
          return modelResponse({
            status: 'changes_requested',
            summary: '수정 요청',
            findings: [
              {
                path: 'README.md',
                line: 1,
                defect: '결함',
                impact: '표시 오류',
                evidence: '본문',
                fix: '수정',
              },
            ],
          });
        return modelResponse({
          status: 'pass',
          summary: '수정 사항을 확인했습니다.',
          findings: [],
        });
      }
      assert.equal(hostname, 'api.github.com');
      if (pathname === '/graphql') {
        assert.equal(options.headers.authorization, 'Bearer mock-publisher');
        if (scenario === 'interrupted-before-commit' && !resumed)
          throw Error('not accepted');
        const input = body.variables.input;
        if (scenario === 'issue-title-fallback')
          assert.equal(
            input.message.headline,
            '🎨 이슈 팝업: 제목 옆에 활동량 표시하고 파티 목록 정리',
          );
        assert.equal(input.expectedHeadOid, head);
        assert.equal(input.branch.branchName, branch);
        const published = Buffer.from(
          input.fileChanges.additions[0].contents,
          'base64',
        ).toString();
        const legacyFormat = [
          'ci-format-repair',
          'pre-review-format-repair',
        ].includes(scenario);
        assert.equal(
          published,
          commits && !legacyFormat
            ? '# Revision' + commits + '\n'
            : '# Updated\n',
        );
        git(remote, 'switch', branch);
        // Simulate a previously published, reviewed HEAD from before pre-publication formatting.
        writeFileSync(
          join(remote, 'README.md'),
          legacyFormat && !commits ? '# Updated' : published,
        );
        git(remote, 'add', 'README.md');
        git(
          remote,
          'commit',
          '-m',
          input.message.headline,
          '-m',
          input.message.body,
        );
        head = git(remote, 'rev-parse', 'HEAD');
        commits++;
        git(remote, 'switch', 'main');
        if (['after', 'merge-conflict', 'adjacent-line'].includes(scenario))
          advance();
        if (scenario === 'interrupted-commit') throw Error('lost response');
        return Response.json({
          data: { createCommitOnBranch: { commit: { oid: head } } },
        });
      }
      assert.ok(pathname.startsWith(prefix));
      const path = pathname.slice(prefix.length);
      if (path === '/collaborators/tester/permission')
        return Response.json({
          permission:
            resumed && scenario === 'manual-ci-read-only' ? 'read' : 'write',
        });
      if (path === '/issues/15' && scenario === 'first-guard' && !resumed)
        throw Error('initial network failure');
      if (path === '/issues/15')
        return Response.json({
          title:
            scenario === 'issue-title-fallback'
              ? '🎨 이슈 팝업: 제목 옆에 활동량 표시하고 파티 목록 정리'
              : 'Test issue',
          body: issueBody,
          state:
            resumed && scenario === 'manual-ci-closed-issue'
              ? 'closed'
              : 'open',
          labels: [
            { name: claudeDeveloper ? 'ai:develop:claude' : 'ai:develop' },
            ...(bothLabels ? [{ name: 'ai:develop:claude' }] : []),
            ...(developerChanged && resumed ? [{ name: 'ai:develop' }] : []),
            ...(blocked ? [{ name: 'ai:stop' }] : []),
          ],
        });
      if (path === '/git/ref/heads/main') {
        if (
          scenario === 'publisher-auth' &&
          options.headers.authorization === 'Bearer mock-publisher'
        ) {
          return Response.json({ message: 'Bad credentials' }, { status: 401 });
        }
        return Response.json({ object: { sha: base } });
      }
      if (path === '/git/ref/heads/' + branch) {
        if (head) head = git(remote, 'rev-parse', branch);
        if (pr) pr.head.sha = head;
        if (scenario === 'review-revision' && commits === 2 && !staleRead) {
          staleRead = true;
          const previousHead = git(remote, 'rev-parse', branch + '^');
          if (delayedPull) pr.head.sha = previousHead;
          else return Response.json({ object: { sha: previousHead } });
        }
        return head
          ? Response.json({ object: { sha: head } })
          : Response.json({}, { status: 404 });
      }
      if (path === '/git/refs' && options.method === 'POST') {
        head = body.sha;
        git(remote, 'branch', branch, head);
        return Response.json({}, { status: 201 });
      }
      if (path === '/actions/workflows/ci.yml/runs') {
        assert.equal(options.headers.authorization, 'Bearer mock-actions');
        assert.equal(searchParams.get('head_sha'), head);
        const conclusion =
          scenario === 'pre-review-cancelled' && !resumed
            ? 'cancelled'
            : (scenario.startsWith('pre-review-') &&
                  scenario !== 'pre-review-cancelled' &&
                  (commits === 1 || scenario === 'pre-review-repair-limit')) ||
                (manualCi &&
                  resumed &&
                  commits === 1 &&
                  scenario !== 'manual-ci-passing' &&
                  !(
                    scenario === 'manual-ci-passes-before-reservation' &&
                    manualDiagnosticRead
                  ))
              ? 'failure'
              : 'success';
        return Response.json({
          workflow_runs: [
            {
              id:
                manualCiBaseShift && resumed && commits === 1
                  ? manualCiRun
                  : commits,
              run_attempt: 1,
              head_sha: head,
              pull_requests: [{ number: pr.number }],
              status: 'completed',
              conclusion,
            },
          ],
        });
      }
      if (/^\/actions\/runs\/(?:1|2|51)\/attempts\/1\/jobs$/.test(path)) {
        return Response.json({
          jobs: [
            {
              id: 45,
              name:
                scenario === 'pre-review-ui-failure'
                  ? 'UI test'
                  : 'Test and build',
              conclusion: 'failure',
              steps:
                scenario === 'pre-review-format-repair'
                  ? [
                      {
                        name: 'Run npm run format:check',
                        conclusion: 'failure',
                      },
                    ]
                  : [],
            },
          ],
        });
      }
      if (path === '/check-runs/45/annotations') {
        if (manualCi) manualDiagnosticRead = true;
        const ui = scenario === 'pre-review-ui-failure';
        return Response.json([
          {
            annotation_level: 'failure',
            path: ui ? 'e2e/layout.spec.ts' : 'src/main.tsx',
            start_line: 42,
            message: ui
              ? 'locator failed\nExpected: 407.75\nReceived: 69.59\n측정 첨부 「배치」: {"width":69.59}'
              : 'Property does not exist',
          },
        ]);
      }
      if (path === '/pulls') {
        if (
          scenario === 'resume-before-pr' &&
          commits &&
          !pr &&
          !interrupted &&
          last &&
          saved().recovery.draft
        ) {
          interrupted = true;
          advance();
          throw Error('network down before PR');
        }
        if (options.method === 'GET')
          return Response.json(
            pr &&
              searchParams.get('state') === (pr.merged_at ? 'closed' : 'open')
              ? [pr]
              : [],
          );
        assert.equal(options.headers.authorization, 'Bearer mock-publisher');
        if (scenario === 'issue-title-fallback')
          assert.equal(
            body.title,
            '🎨 이슈 팝업: 제목 옆에 활동량 표시하고 파티 목록 정리',
          );
        assert.match(body.body, /Closes #\d+/);
        assert.match(body.body, /게시 시점 결과 대기/);
        assert.match(body.body, /\/actions\/runs\/\d+\/attempts\/\d+/);
        assert.equal(body.draft, true);
        assert.equal(body.base, 'main');
        assert.equal(body.head, branch);
        assert.equal(pr, undefined);
        if (scenario === 'interrupted-before-pr' && !resumed)
          throw Error('not accepted');
        prPosts++;
        if (scenario === 'pr-service-before' && prPosts === 1)
          return Response.json({}, { status: 500 });
        creations++;
        pr = {
          number: 23,
          title: body.title,
          draft: true,
          body: body.body,
          head: { ref: branch, sha: head, repo: { full_name: repository } },
          base: { ref: 'main', repo: { full_name: repository } },
        };
        if (scenario === 'interrupted-created-pr' && !resumed)
          throw Error('lost response');
        if (scenario === 'pr-service-after' && prPosts === 1)
          return Response.json({}, { status: 500 });
        return Response.json(pr);
      }
      if (path === '/issues/23/comments') {
        if (
          scenario === 'review-service-late-visible' &&
          options.method === 'GET' &&
          postedReview &&
          saved().recovery.reviewPublication?.delayedRetryReserved
        )
          return Response.json([
            {
              id: 23,
              user: { login: 'github-actions[bot]' },
              body: postedReview,
            },
          ]);
        if (
          options.method === 'GET' &&
          ['interrupted-visible-review', 'review-service-after'].includes(
            scenario,
          ) &&
          postedReview
        )
          return Response.json([
            { user: { login: 'github-actions[bot]' }, body: postedReview },
          ]);
        if (options.method === 'GET')
          return Response.json(
            scenario === 'review-human' && reviews
              ? [
                  {
                    user: { login: 'github-actions[bot]' },
                    body: `Claude 리뷰 · ${head}\n\n기준을 확인해 주세요.\n\nGenerated by Claude`,
                  },
                ]
              : [],
          );
        assert.match(
          body.body,
          claudeDeveloper ? /Generated by Codex/ : /Generated by Claude/,
        );
        reviewPosts++;
        if (scenario === 'review-service-late-visible') {
          if (reviewPosts === 2) {
            postedReview = body.body;
            reviews++;
          }
          return Response.json({}, { status: 502 });
        }
        if (
          ['review-service-delayed', 'review-service-drift'].includes(
            scenario,
          ) &&
          reviewPosts <= 2
        )
          return Response.json({}, { status: 503 });
        if (scenario === 'legacy-rejection' && !resumed)
          return Response.json({}, { status: 500 });
        if (scenario === 'review-service-before' && reviewPosts === 1)
          return Response.json({}, { status: 500 });
        reviews++;
        postedReview = body.body;
        if (scenario === 'review-service-after' && reviewPosts === 1)
          return Response.json({}, { status: 502 });
        if (
          ['interrupted-review-record', 'interrupted-visible-review'].includes(
            scenario,
          )
        )
          throw Error('lost acknowledgement');
        return Response.json({ id: 23 });
      }
      if (path === '/issues/15/comments' && options.method === 'GET')
        return Response.json(
          last
            ? [{ id: 15, user: { login: 'github-actions[bot]' }, body: last }]
            : [],
        );
      if (path === '/issues/15/comments' || path === '/issues/comments/15') {
        const firstPost = options.method === 'POST' && ++journalPosts === 1;
        if (firstPost && scenario === 'journal-conflicting') {
          last = '다른 갱신\n' + body.body;
          return Response.json({}, { status: 503 });
        }
        if (
          scenario === 'journal-unavailable' ||
          (firstPost && scenario === 'journal-before-write')
        )
          return Response.json({}, { status: 500 });
        last = body.body;
        if (firstPost && scenario === 'journal-after-write')
          return Response.json({}, { status: 500 });
        const state = JSON.parse(
          Buffer.from(
            body.body.match(/agentopia-ai-state:([^ ]+)/)[1],
            'base64',
          ),
        );
        assert.equal(state.issue, 15);
        if (
          scenario === 'review-service-drift' &&
          !advances &&
          state.recovery?.reviewPublication?.delayedRetryReserved
        )
          advance();
        states.push(state.status);
        return Response.json({ id: 15 });
      }
      throw new Error('Unexpected request ' + path);
    });

    const runner = new URL('./run.mjs?case=' + testCase, import.meta.url);
    if (['journal-unavailable', 'journal-conflicting'].includes(scenario)) {
      await assert.rejects(
        import(runner + '?first'),
        /진행 댓글을 안전하게 저장/,
      );
      assert.equal(journalPosts, scenario === 'journal-unavailable' ? 2 : 1);
      assert.equal(developmentCalls, 0);
      assert.equal(commits, 0);
      if (scenario === 'journal-conflicting')
        assert.ok(last.startsWith('다른 갱신'));
      return;
    }
    if (scenario === 'legacy-rejection') {
      await assert.rejects(import(runner + '?first'));
      const old = saved();
      assert.equal(
        old.recovery.reviewPublication.result.status,
        'changes_requested',
      );
      delete old.recovery.reviewPublication.body;
      delete old.recovery.reviewPublication.retryable;
      last = last.replace(
        /agentopia-ai-state:[^ ]+/,
        'agentopia-ai-state:' +
          Buffer.from(JSON.stringify(old)).toString('base64'),
      );
      writeFileSync(
        event,
        JSON.stringify({
          repository: { full_name: repository },
          sender: { login: 'tester' },
          inputs: { development_note: 'CI에서 확인한 결함' },
        }),
      );
      process.env.GITHUB_RUN_ID = '2';
      resumed = true;
      await import(runner + '?manual');
      assert.equal(saved().status, 'ready');
      assert.equal(commits, 2);
      assert.equal(reviewCalls, 2);
      assert.equal(saved().reviews[0].head, head);
      return;
    }
    if (scenario === 'output-exhausted') {
      // A change that does not fit is handed over instead of failing the run.
      await import(runner + '?exhausted');
      assert.equal(saved().status, 'needs_human');
      assert.equal(saved().recovery.modelRecoveries, 2);
      assert.equal(saved().recovery.pending, undefined);
      assert.equal(developmentCalls, 3);
      assert.equal(commits, 0);
      assert.equal(eventTypes().at(-1), 'limit_reached');
      assert.match(saved().reason, /이슈를 나누거나 직접 개발/);
      assert.match(
        saved().reason,
        /다루던 파일: src\/main\.tsx, e2e\/settings\.spec\.ts$/,
      );
      return;
    }
    if (scenario === 'publisher-auth') {
      await import(runner + '?publisher-auth');
      assert.equal(saved().status, 'needs_human');
      assert.equal(saved().failureCode, 'publisher_auth');
      assert.match(saved().reason, /AI_AUTOMATION_TOKEN/);
      assert.match(readFileSync(stepSummary, 'utf8'), /모델 호출 없음/);
      assert.equal(developmentCalls, 0);
      assert.equal(checks.length, 0);
      assert.equal(head, undefined);
      assert.equal(saved().recovery.pending, undefined);
      return;
    }
    if (scenario === 'repeated-stale-edit' || scenario === 'blocked-edit') {
      await assert.rejects(import(runner + '?first'));
      assert.equal(saved().status, 'failed');
      const summary = readFileSync(stepSummary, 'utf8');
      assert.match(summary, /^## AI 개발 실패 · \[이슈 #/);
      assert.match(summary, /마지막 단계/);
      assert.match(summary, /\[실행 시도\]/);
      assert.match(summary, /## AI 모델 사용량 \(이 Job\)/);
      assert.ok(summary.includes(saved().reason));
      assert.match(
        saved().reason,
        scenario === 'blocked-edit' ? /허용 범위/ : /1번째 편집.*원문/,
      );
      assert.equal(developmentCalls, scenario === 'blocked-edit' ? 1 : 2);
      assert.equal(commits, 0);
      assert.equal(creations, 0);
      return;
    }
    if (scenario === 'sequence-dispatch') {
      await assert.rejects(
        import(runner + '?missing-sequence-gate'),
        /순차 개발 예약/,
      );
      assert.equal(developmentCalls, 0);
      process.env.AI_SEQUENTIAL_PARENT = '10';
      t.after(() => delete process.env.AI_SEQUENTIAL_PARENT);
      await import(runner + '?reserved-sequence');
      assert.equal(saved().status, 'ready');
      assert.equal(developmentCalls, 1);
      assert.equal(commits, 1);
      return;
    }
    const uncertain = scenario.startsWith('interrupted');
    if (
      uncertain ||
      scenario === 'first-guard' ||
      scenario === 'resume-before-pr'
    )
      await assert.rejects(import(runner + '?first'));
    else await import(runner + '?first');
    if (lowerPriorityEvent) {
      assert.equal(last, undefined);
      assert.equal(developmentCalls, 0);
      assert.match(
        readFileSync(stepSummary, 'utf8'),
        /선택되지 않은 개발 승인 라벨/,
      );
      return;
    }
    if (bothLabels || developerChanged) {
      assert.equal(saved().status, 'ready');
      assert.equal(saved().developer, developerChanged ? 'claude' : 'codex');
      assert.equal(developmentCalls, 1);
      if (developerChanged) {
        resumed = true;
        process.env.GITHUB_RUN_ID = '2';
        process.env.GITHUB_EVENT_NAME = 'workflow_dispatch';
        writeFileSync(
          event,
          JSON.stringify({
            repository: { full_name: repository },
            sender: { login: 'tester' },
          }),
        );
        await import(runner + '?changed-developer');
        assert.equal(developmentCalls, 1);
        assert.equal(saved().status, 'needs_human');
        assert.match(saved().reason, /개발 담당 라벨/);
      }
      return;
    }
    if (manualCi) {
      const preReview =
        scenario === 'manual-ci-pre-review' || manualCiBaseShift;
      const checkpoint = saved();
      checkpoint.status = 'needs_human';
      checkpoint.reason = preReview
        ? '리뷰 전 자동 수정 한도(1회)에 도달했습니다.'
        : 'CI 자동 수정 한도(1회)에 도달했습니다.';
      checkpoint.recovery[preReview ? 'preReviewRepairs' : 'ciRepairs'] = 1;
      if (preReview) {
        checkpoint.failureCode = 'pre_review_ci_repair_limit';
        delete checkpoint.reviews;
      }
      function restore(record) {
        last = last.replace(
          /agentopia-ai-state:[^ ]+/,
          'agentopia-ai-state:' +
            Buffer.from(JSON.stringify(record)).toString('base64'),
        );
      }
      restore(checkpoint);
      const run = (id) => (process.env.GITHUB_RUN_ID = id);
      run('2');
      resumed = true;
      if (scenario === 'manual-ci-base-shift') advance();
      if (scenario === 'manual-ci-stop') blocked = true;
      if (scenario === 'manual-ci-closed-pr')
        pr.merged_at = '2026-01-01T00:00:00Z';
      if (scenario === 'manual-ci-manual-head') {
        git(remote, 'switch', branch);
        git(remote, 'commit', '--allow-empty', '-m', 'human change');
        git(remote, 'switch', 'main');
      }
      const dispatch = (inputs) =>
        writeFileSync(
          event,
          JSON.stringify({
            repository: { full_name: repository },
            sender: { login: 'tester' },
            inputs,
          }),
        );
      const manualInputs = {
        manual_ci_attempt:
          scenario === 'manual-ci-stale-attempt' ? '1/2' : '1/1',
        development_note: '재현 조건',
      };
      dispatch(manualInputs);
      if (
        scenario !== 'manual-ci-success' &&
        scenario !== 'manual-ci-pre-review'
      ) {
        await assert.rejects(import(runner + '?manual-ci'), (error) => {
          const summary = readFileSync(stepSummary, 'utf8');
          assert.match(summary, /운영자 CI 재개 거부/);
          assert.ok(summary.includes(error.message));
          if (manualCiBaseShift) assert.match(summary, /일반 수동 재개/);
          return true;
        });
        assert.equal(developmentCalls, 1);
        assert.equal(commits, 1);
        assert.deepEqual(saved(), checkpoint);
        if (!manualCiBaseShift) return;

        run('3');
        dispatch({});
        await import(runner + '?manual-ci-refresh-base');
        assert.equal(saved().status, 'needs_human');
        assert.equal(saved().failureCode, 'pre_review_ci_repair_limit');
        assert.equal(saved().base, base);
        assert.notEqual(saved().head, checkpoint.head);
        assert.equal(saved().recovery.manualCiRepair, undefined);
        assert.equal(developmentCalls, 1);
        checkpoint.head = saved().head;
        run('4');
        dispatch({ ...manualInputs, manual_ci_attempt: `${manualCiRun}/1` });
      }
      await import(runner + '?accepted-manual-ci');
      assert.equal(saved().status, 'ready');
      assert.equal(saved().reviews[0].head, head);
      assert.notEqual(head, checkpoint.head);
      assert.equal(reviewCalls, 2);
      assert.equal(developmentCalls, 2);
      assert.equal(commits, 2);
      const reservation = {
        sourceHead: checkpoint.head,
        ciAttempt: `${manualCiRun}/1`,
        runId: manualCiBaseShift ? 4 : 2,
      };
      assert.deepEqual(saved().recovery.manualCiRepair, reservation);
      assert.equal(
        saved().recovery[preReview ? 'preReviewRepairs' : 'ciRepairs'],
        1,
      );
      const stoppedAgain = {
        ...saved(),
        status: 'needs_human',
        reason: checkpoint.reason,
      };
      restore(stoppedAgain);
      await assert.rejects(
        import(runner + '?duplicate-manual-ci'),
        /이미 처리한/,
      );
      run(manualCiBaseShift ? '5' : '3');
      await assert.rejects(
        import(runner + '?manual-ci-exhausted'),
        /이미 예약했습니다/,
      );
      assert.deepEqual(saved(), stoppedAgain);
      assert.equal(developmentCalls, 2);
      assert.equal(commits, 2);
      return;
    }
    if (scenario.startsWith('prepublish-')) {
      const summary = readFileSync(stepSummary, 'utf8');
      // Check repairs stay in one development conversation (the review adds one more).
      assert.equal(
        saved().recovery.modelSessions,
        scenario === 'prepublish-repair' ? 2 : 1,
      );
      if (scenario === 'prepublish-repair') {
        assert.equal(saved().status, 'ready');
        assert.equal(developmentCalls, 2);
        assert.equal(commits, 1);
        assert.equal(checks.length, 2);
        assert.deepEqual(
          checks[1].changes.map(({ path }) => path),
          ['README.md'],
        );
        assert.match(
          last,
          /게시 전 검사 실패 · 타입 검사 · 4초 · e2e\/layout\.spec\.ts:7/,
        );
        assert.match(
          last,
          /게시 전 검사 통과 · 타입 검사·UI 테스트 3개 · 61초/,
        );
        assert.match(summary, /게시 전 검사 통과/);
      } else {
        assert.equal(saved().status, 'needs_human');
        assert.equal(commits, 0);
        assert.equal(creations, 0);
        if (scenario === 'prepublish-limit') {
          assert.equal(developmentCalls, 3);
          assert.equal(checks.length, 3);
          assert.match(
            saved().reason,
            /게시 전 검사를 통과하지 못했습니다\(수정 2\/2회\).*TS2339/,
          );
        } else {
          assert.equal(developmentCalls, 1);
          assert.match(saved().reason, /게시 전 검사를 실행하지 못했습니다/);
        }
        assert.match(summary, /사람 확인 필요/);
      }
      return;
    }
    if (scenario === 'pre-review-cancelled') {
      assert.equal(saved().status, 'waiting_ci');
      assert.match(last, /^\*\*1차 실행 · 리뷰 전 CI 대기/);
      assert.equal(reviewCalls, 0);
      assert.equal(developmentCalls, 1);
      process.env.GITHUB_RUN_ID = '2';
      resumed = true;
      await import(runner + '?retry-ci');
      assert.equal(saved().status, 'ready');
      assert.equal(reviewCalls, 1);
      assert.equal(developmentCalls, 1);
      return;
    }
    if (scenario === 'pre-review-format-repair') {
      assert.equal(developmentCalls, 1);
      assert.equal(commits, 2);
      assert.equal(reviewCalls, 1);
      assert.equal(saved().status, 'ready');
      assert.equal(saved().reviews[0].head, head);
      assert.equal(saved().recovery.formatRepair, true);
      assert.equal(saved().recovery.preReviewRepairs, undefined);
      assert.equal(saved().recovery.ciRepairs, undefined);
      assert.equal(saved().recovery.modelSessions, 2);
      return;
    }
    if (scenario.startsWith('pre-review-')) {
      // The progress journal names the failed test and location in one line.
      assert.match(
        last,
        scenario === 'pre-review-ui-failure'
          ? /리뷰 전 검사 실패 · e2e\/layout\.spec\.ts:42 locator failed Expected: 407\.75 Received: 69\.59 · 자동 수정 예정/
          : /리뷰 전 검사 실패 · src\/main\.tsx:42 Property does not exist · 자동 수정 예정/,
      );
      assert.ok(!last.includes('측정 첨부'));
      assert.equal(developmentCalls, 2);
      assert.equal(commits, 2);
      assert.equal(creations, 1);
      assert.equal(saved().recovery.preReviewRepairs, 1);
      if (scenario === 'pre-review-repair-limit') {
        assert.equal(reviewCalls, 0);
        assert.equal(saved().status, 'needs_human');
        assert.match(
          saved().reason,
          /^리뷰 전 자동 수정 한도\(1회\)에 도달했습니다\. src\/main\.tsx:42 Property does not exist · /,
        );
        assert.ok(eventTypes().includes('pre_review_failed'));
        assert.ok(eventTypes().includes('ci_repair'));
        assert.equal(eventTypes().at(-1), 'limit_reached');
        await import(runner + '?duplicate-ci');
        assert.equal(developmentCalls, 2);
      } else {
        assert.equal(reviewCalls, 1);
        assert.equal(saved().status, 'ready');
        assert.equal(saved().reviews[0].head, head);
      }
      return;
    }
    if (scenario.startsWith('review-service-')) {
      assert.equal(saved().status, 'ready');
      assert.equal(reviews, 1);
      assert.equal(reviewCalls, scenario === 'review-service-drift' ? 2 : 1);
      assert.equal(saved().reviews[0].head, head);
      assert.equal(
        reviewPosts,
        {
          'review-service-before': 2,
          'review-service-after': 1,
          'review-service-delayed': 3,
          'review-service-late-visible': 2,
          'review-service-drift': 3,
        }[scenario],
      );
      return;
    }
    if (scenario.startsWith('pr-service-')) {
      assert.equal(saved().status, 'ready');
      assert.equal(prPosts, scenario === 'pr-service-after' ? 1 : 2);
      assert.equal(developmentCalls, 1);
      assert.equal(creations, 1);
      return;
    }
    if (scenario.startsWith('journal-')) {
      assert.equal(saved().status, 'ready');
      assert.equal(journalPosts, scenario === 'journal-after-write' ? 1 : 2);
      assert.equal(developmentCalls, 1);
      assert.equal(commits, 1);
      return;
    }
    if (scenario === 'timeout-stop') {
      assert.equal(saved().status, 'needs_human');
      assert.equal(saved().failureCode, 'stop_requested');
      assert.equal(eventTypes().at(-1), 'manual_stop');
      assert.equal(developmentCalls, 1);
      assert.equal(commits, 0);
      return;
    }
    if (scenario === 'development-human') {
      assert.equal(saved().status, 'needs_human');
      const summary = readFileSync(stepSummary, 'utf8');
      assert.match(summary, /^## 사람 확인 필요/m);
      assert.ok(summary.includes(saved().reason));
      writeFileSync(
        event,
        JSON.stringify({
          repository: { full_name: repository },
          sender: { login: 'tester' },
          inputs: { development_note: '관련 테스트 위치' },
        }),
      );
      await manualResume();
      return;
    }
    if (scenario.startsWith('review-')) {
      const ready = scenario === 'review-revision';
      if (ready) assert.equal(staleRead, true);
      assert.equal(saved().status, ready ? 'ready' : 'needs_human');
      assert.equal(
        readFileSync(stepOutput, 'utf8'),
        ready ? 'ready=true\n' : '',
      );
      assert.equal(saved().reviews[0].head, head);
      assert.equal(creations, 1);
      assert.equal(commits, ready ? 2 : scenario === 'review-limit' ? 3 : 1);
      assert.equal(reviewCalls, commits);
      assert.equal(
        developmentCalls,
        commits + Number(scenario === 'review-no-change'),
      );
      if (scenario === 'review-limit') {
        assert.match(saved().reason, /수정 한도/);
        assert.equal(eventTypes().at(-1), 'limit_reached');
      }
      if (scenario === 'review-no-change')
        assert.match(saved().reason, /적용할 변경/);
      const calls = developmentCalls + reviewCalls;
      await import(runner + '?duplicate');
      assert.equal(developmentCalls + reviewCalls, calls);
      if (scenario === 'review-human') {
        writeFileSync(
          event,
          JSON.stringify({
            repository: { full_name: repository },
            sender: { login: 'tester' },
            inputs: { review_note: '모바일 재현 조건' },
          }),
        );
        await manualResume();
        assert.equal(developmentCalls, 1);
        assert.equal(reviewCalls, 2);
      }
      return;
    }
    async function manualResume() {
      process.env.GITHUB_RUN_ID = '2';
      resumed = true;
      await import(runner + '?manual');
      assert.equal(saved().status, 'ready');
      assert.equal(commits, 1);
      assert.equal(creations, 1);
    }
    if (
      [
        'initial-stop',
        'first-guard',
        'interrupted-development',
        'interrupted-review',
      ].includes(scenario)
    ) {
      if (scenario.startsWith('interrupted')) {
        assert.equal(saved().status, 'failed');
        assert.equal(saved().recovery.pending, undefined);
        const calls = developmentCalls + reviewCalls;
        await import(runner + '?duplicate');
        assert.equal(developmentCalls + reviewCalls, calls);
      }
      blocked = false;
      await manualResume();
      return;
    }
    if (
      ['restart-limit', 'update-limit', 'merge-conflict'].includes(scenario)
    ) {
      assert.equal(saved().status, 'needs_human');
      if (scenario === 'restart-limit') {
        assert.equal(saved().recovery.restarts, 1);
        assert.equal(commits, 0);
      } else
        assert.equal(
          saved().recovery.updates,
          scenario === 'merge-conflict' ? 1 : 2,
        );
      if (scenario !== 'merge-conflict') await manualResume();
      return;
    }
    if (
      ['ci-repair', 'ci-format-repair'].includes(scenario) ||
      scenario.startsWith('post-ci-')
    ) {
      const formatOnly = scenario === 'ci-format-repair';
      const original = saved();
      const dispatch = (run) =>
        writeFileSync(
          event,
          JSON.stringify({
            repository: { full_name: repository },
            sender: { login: 'github-actions[bot]' },
            inputs: {
              issue: '15',
              recovery_run: String(run),
              ci_attempt: '53/2',
              ci_feedback: formatOnly
                ? 'npm run format:check'
                : 'e2e/dialogs.spec.ts:94 locator failed',
            },
          }),
        );
      process.env.GITHUB_RUN_ID = '2';
      dispatch(original.runId);
      await import(runner + '?repair');
      if (scenario.startsWith('post-ci-')) {
        assert.equal(
          saved().status,
          scenario === 'post-ci-limit' ? 'needs_human' : 'ready',
        );
        assert.equal(saved().recovery.reviewRevisions, 2);
        assert.equal(saved().recovery.ciReviewHead, undefined);
        await import(runner + '?duplicate-recovery');
        assert.equal(developmentCalls, 5);
        assert.equal(reviewCalls, 5);
        return;
      }
      assert.equal(saved().status, 'ready');
      assert.notEqual(saved().head, original.head);
      assert.deepEqual(saved().recovery.ciRepair, {
        sourceHead: original.head,
        ciAttempt: '53/2',
        runId: 2,
        attempt: 1,
        limit: 1,
      });
      assert.equal(saved().reviews[0].head, saved().head);
      await import(runner + '?duplicate-repair');
      dispatch(saved().runId);
      process.env.GITHUB_RUN_ID = '3';
      await import(runner + '?second-failure');
      assert.equal(saved().status, 'needs_human');
      assert.equal(reviewCalls, 2);
      assert.equal(developmentCalls, formatOnly ? 1 : 2);
      if (formatOnly) {
        assert.equal(saved().recovery.formatRepair, true);
        assert.equal(saved().recovery.ciRepairs, undefined);
      }
      assert.equal(creations, 1);
      return;
    }
    if (
      ['completion-dispatch', 'blocked-ci', 'blocked-ci-drift'].includes(
        scenario,
      )
    ) {
      const original = saved();
      process.env.GITHUB_RUN_ID = '2';
      writeFileSync(
        event,
        JSON.stringify({
          repository: { full_name: repository },
          sender: { login: 'github-actions[bot]' },
          inputs: {
            issue: '15',
            recovery_run: String(original.runId),
            ci_blocker: scenario.startsWith('blocked-ci')
              ? '실패한 자동화 검사 (CI 링크)'
              : undefined,
          },
        }),
      );
      if (scenario === 'blocked-ci') {
        const calls = { reviewCalls, developmentCalls, commits };
        await import(runner + '?blocked');
        assert.equal(saved().status, 'needs_human');
        assert.equal(saved().reason, '실패한 자동화 검사 (CI 링크)');
        await import(runner + '?duplicate');
        assert.deepEqual({ reviewCalls, developmentCalls, commits }, calls);
        return;
      }
      if (scenario !== 'blocked-ci-drift') {
        await import(runner + '?no-drift');
        assert.deepEqual(saved(), original);
      }
      advance();
      await import(runner + '?from-completion');
      assert.equal(saved().recovery.updates, 1);
      assert.equal(saved().base, base);
      assert.notEqual(saved().head, original.head);
      assert.equal(saved().reviews[0].head, saved().head);
      assert.equal(saved().status, 'ready');
      await import(runner + '?same-dispatch-again');
      const revised = scenario === 'blocked-ci-drift';
      assert.equal(reviews, revised ? 3 : 2);
      assert.equal(developmentCalls, revised ? 2 : 1);
      assert.equal(commits, revised ? 2 : 1);
      return;
    }
    if (scenario === 'merged-resume') {
      pr.merged_at = '2026-11-25T00:00:00Z';
      pr.merge_commit_sha = 'b'.repeat(40);
      await manualResume();
      assert.match(saved().reason, /머지/);
      assert.equal(eventTypes().at(-1), 'manual_resume');
      assert.equal(developmentCalls, 1);
      assert.equal(reviewCalls, 1);
      return;
    }
    if (
      ['interrupted-before-commit', 'interrupted-before-pr'].includes(scenario)
    ) {
      await manualResume();
      assert.equal(
        developmentCalls,
        scenario === 'interrupted-before-commit' ? 2 : 1,
      );
      assert.equal(reviewCalls, 1);
      return;
    }
    if (['interrupted-created-pr', 'interrupted-commit'].includes(scenario)) {
      await manualResume();
      assert.equal(developmentCalls, 1);
      assert.equal(reviewCalls, 1);
      return;
    }
    if (scenario === 'interrupted-visible-review') {
      await manualResume();
      assert.equal(reviewCalls, 1);
      assert.equal(reviews, 1);
      return;
    }
    if (['interrupted-review-record', 'interrupted-commit'].includes(scenario))
      process.env.GITHUB_RUN_ID = '2';
    if (scenario.startsWith('upstream-')) {
      const reviewed = saved().head;
      advance();
      git(remote, 'switch', branch);
      git(remote, 'merge', '--no-edit', 'main');
      if (scenario === 'upstream-extra') {
        writeFileSync(join(remote, 'extra'), 'manual');
        git(remote, 'add', 'extra');
        git(remote, 'commit', '-m', 'manual addition');
      }
      git(remote, 'switch', 'main');
      await import(runner + '?changed');
      assert.equal(saved().status, 'needs_human');
      process.env.GITHUB_RUN_ID = '2';
      await import(runner + '?manual');
      if (scenario === 'upstream-extra') {
        assert.equal(saved().status, 'needs_human');
        assert.equal(saved().recovery.head, reviewed);
        assert.equal(reviews, 1);
      } else {
        assert.equal(saved().status, 'ready');
        assert.notEqual(saved().head, reviewed);
        assert.equal(saved().reviews[0].head, head);
        assert.equal(reviews, 2);
      }
      return;
    }
    if (scenario === 'manual-head') {
      git(remote, 'switch', branch);
      git(remote, 'commit', '--allow-empty', '-m', 'human change');
      git(remote, 'switch', 'main');
    }
    if (scenario === 'edited-issue') issueBody = 'New requirements';
    if (scenario === 'edited-pr') pr.title = 'Changed manually';
    const prior = { reviewCalls, developmentCalls, commits, creations };
    if (scenario === 'resume-before-pr') {
      assert.equal(developmentCalls, 1);
      assert.equal(creations, 0);
      assert.equal(commits, 1);
      assert.equal(saved().recovery.pending, undefined);
      await import(runner + '?after-published');
      assert.equal(saved().status, 'ready');
      assert.equal(saved().recovery.updates, 1);
      assert.equal(creations, 1);
      assert.equal(reviews, 1);
      assert.equal(developmentCalls, 1);
      return;
    }
    await import(runner + '?resume');
    assert.deepEqual(
      { reviewCalls, developmentCalls, commits, creations },
      prior,
    );
    if (
      uncertain ||
      ['manual-head', 'edited-issue', 'edited-pr'].includes(scenario)
    ) {
      assert.equal(saved().status, 'needs_human');
      if (scenario !== 'edited-issue' && !uncertain)
        assert.equal(eventTypes().at(-1), 'manual_change');
      return;
    }
    assert.equal(saved().status, 'ready');
    assert.equal(saved().head, git(remote, 'rev-parse', branch));
    assert.equal(saved().base, base);
    assert.equal(saved().reviews[0].head, saved().head);
    assert.equal(
      developmentCalls,
      ['before', 'stale-edit', 'output-recovery', 'timeout-recovery'].includes(
        scenario,
      )
        ? 2
        : 1,
    );
    assert.equal(commits, 1);
    assert.equal(creations, 1);
    assert.equal(reviews, 1);
    assert.equal(reviewCalls, scenario === 'during-review' ? 2 : 1);
    assert.equal(
      saved().recovery.updates,
      ['after', 'adjacent-line', 'during-review'].includes(scenario) ? 1 : 0,
    );
    assert.equal(saved().recovery.restarts, scenario === 'before' ? 1 : 0);
    if (scenario === 'adjacent-line') {
      assert.equal(saved().recovery.conflicts, 1);
      assert.equal(
        git(remote, 'show', branch + ':README.md'),
        '# Updated\nConcurrent addition\n=======',
      );
    }
    blocked = true;
    await import(runner + '?stop');
    assert.equal(states.at(-1), 'needs_human');
    assert.equal(saved().failureCode, 'stop_requested');
    assert.equal(saved().schemaVersion, 1);
  });
}
