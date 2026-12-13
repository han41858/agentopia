import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  annotation,
  failureText,
  formatFailures,
  repairTargets,
  summarizeFailures,
  uiFailures,
} from './ui-report.mjs';

const esc = '\u001b';
// Trimmed from a real `playwright test --reporter=json` run in the isolated check.
const closeTo = {
  message: `Error: 왕국 너비\n\n${esc}[2mexpect(${esc}[22m${esc}[31mreceived${esc}[39m${esc}[2m).${esc}[22mtoBeCloseTo${esc}[2m(${esc}[22m${esc}[32mexpected${esc}[39m${esc}[2m, ${esc}[22mprecision${esc}[2m)${esc}[22m\n\nExpected: ${esc}[32m407.75${esc}[39m\nReceived: ${esc}[31m69.59${esc}[39m\n\nExpected precision:    1\nExpected difference: < ${esc}[32m0.05${esc}[39m\nReceived difference:   ${esc}[31m338.16${esc}[39m\n\n   8 |       contentType: 'application/json',\n> 10 |     expect(width, '왕국 너비').toBeCloseTo(407.75, 1);\n     |                            ^\n    at /work/e2e/layout.spec.ts:10:28`,
  location: { file: '/work/e2e/layout.spec.ts', line: 10, column: 28 },
};

function report(errors, extra = {}) {
  return {
    suites: [
      {
        title: 'layout.spec.ts',
        file: 'layout.spec.ts',
        specs: [],
        suites: [
          {
            title: '모바일 배치',
            file: 'layout.spec.ts',
            specs: [
              {
                title: '왕국 두 개를 나란히 배치',
                file: 'layout.spec.ts',
                line: 4,
                tests: [
                  {
                    status: 'unexpected',
                    results: [{ status: 'failed', errors }],
                  },
                ],
              },
              {
                title: '통과한 테스트',
                file: 'layout.spec.ts',
                line: 20,
                tests: [
                  { status: 'expected', results: [{ status: 'passed' }] },
                ],
              },
            ],
          },
        ],
      },
    ],
    ...extra,
  };
}

test('keeps the test name, assertion, expected/received values and location', () => {
  const failures = uiFailures(report([closeTo]));
  assert.equal(failures.length, 1);
  const text = formatFailures(failures);
  assert.ok(
    text.startsWith(
      'e2e/layout.spec.ts:10 모바일 배치 › 왕국 두 개를 나란히 배치 — Error: 왕국 너비',
    ),
  );
  assert.match(text, /toBeCloseTo\(expected, precision\)/);
  assert.match(text, /Expected: 407\.75\nReceived: 69\.59/);
  assert.ok(!text.includes(esc));
  assert.ok(!/^\s+at |\|/m.test(text), text);
});

test('recovers the spec frame for browser evaluation errors', () => {
  const failures = uiFailures(
    report([
      {
        message: "TypeError: Cannot read properties of null (reading 'style')",
        stack:
          'TypeError: Cannot read properties of null\n    at eval (eval at evaluate (:291:30), <anonymous>:2:14)\n    at /work/e2e/kingdom.spec.ts:745:7',
        location: { file: 'eval at evaluate (:291:30)', line: 2, column: 14 },
      },
    ]),
  );
  assert.equal(failures[0].path, 'e2e/kingdom.spec.ts');
  assert.equal(failures[0].line, 745);
});

test('falls back to the spec location and reports run errors without paths', () => {
  const failures = uiFailures(
    report([{ message: 'Test timeout of 30000ms exceeded.' }], {
      errors: [
        { message: 'Error: Process from config.webServer exited early.' },
      ],
    }),
  );
  assert.deepEqual(
    failures.map(({ path, line }) => [path, line]),
    [
      ['e2e/layout.spec.ts', 4],
      ['', 0],
    ],
  );
  assert.match(formatFailures(failures), /^Playwright 실행 — Error: Process/m);
});

test('ignores paths outside the checked workspace and bounds long output', () => {
  const failures = uiFailures(
    report([
      {
        message: 'x'.repeat(5_000),
        location: { file: '/etc/passwd', line: 1, column: 1 },
      },
    ]),
  );
  assert.equal(failures[0].path, 'e2e/layout.spec.ts');
  assert.ok(failures[0].message.length <= 900);
  const many = formatFailures(Array.from({ length: 10 }, () => failures[0]));
  assert.ok(many.length <= 4000);
  assert.deepEqual(uiFailures(null), []);
});

const measured = (attachments) => {
  const value = report([closeTo]);
  value.suites[0].suites[0].specs[0].tests[0].results[0].attachments =
    attachments;
  return value;
};
const json = (name, value) => ({
  name,
  contentType: 'application/json',
  body: Buffer.from(
    typeof value === 'string' ? value : JSON.stringify(value),
  ).toString('base64'),
});

test('adds bounded measurement attachments after the assertion', () => {
  const failures = uiFailures(
    measured([
      json('왕국 배치 측정값', { width: 69.59, expected: 407.75 }),
      { name: 'trace', contentType: 'application/zip', path: '/work/t.zip' },
      { name: 'error-context', contentType: 'text/markdown', path: '/x.md' },
    ]),
  );
  const text = formatFailures(failures);
  assert.match(text, /Expected: 407\.75\nReceived: 69\.59/);
  assert.match(
    text,
    /\n측정 첨부 「왕국 배치 측정값」: \{"width":69\.59,"expected":407\.75\}$/,
  );
  assert.ok(!text.includes('trace') && !text.includes('error-context'));
});

test('missing, oversized or malformed attachments keep the diagnostic', () => {
  const huge = { rows: Array.from({ length: 200 }, (_, i) => ({ x: i })) };
  const cases = {
    none: [],
    large: [json('줄별 위치', huge)],
    tooLarge: [
      {
        name: '원본',
        contentType: 'application/json',
        body: 'A'.repeat(300_000),
      },
    ],
    malformed: [json('깨진 JSON', '{"width": ')],
    many: [json('a', 1), json('b', 2), json('c', 3)],
  };
  for (const [name, attachments] of Object.entries(cases)) {
    const [failure] = uiFailures(measured(attachments));
    const text = formatFailures([failure]);
    assert.match(text, /Expected: 407\.75\nReceived: 69\.59/, name);
    assert.ok(text.length <= 1400, name);
    const notes = text
      .split('\n')
      .filter((line) => line.startsWith('측정 첨부'));
    assert.equal(
      notes.length,
      { none: 0, large: 1, tooLarge: 1, malformed: 1, many: 2 }[name],
      name,
    );
    if (name === 'large') assert.match(notes[0], /…\(\d+자 중 앞부분\)$/);
    if (name === 'tooLarge') assert.match(notes[0], /크기 초과로 생략$/);
    if (name === 'malformed')
      assert.match(notes[0], /JSON 형식이 아니어서 생략$/);
  }
});

test('the progress summary is one sanitized line without attachments', () => {
  const failures = uiFailures(
    measured([json('@team [link](https://example.com)', { a: '<b>' })]),
  );
  const summary = summarizeFailures([...failures, failures[0]]);
  assert.ok(!/[\n<>@`[\]]/.test(summary), summary);
  assert.ok(!summary.includes('측정 첨부'));
  assert.match(
    summary,
    /^e2e\/layout\.spec\.ts:10 모바일 배치 › 왕국 두 개를 나란히 배치 — Error: 왕국 너비 .*Received: 69\.59.* 외 1건$/,
  );
  assert.ok(summary.length <= 250);
});

test('CI annotations escape workflow command syntax', () => {
  const [failure] = uiFailures(
    measured([json('측정, 값: 1', { note: 'a\n::error::injected %0A' })]),
  );
  const line = annotation({ ...failure, title: 'a, b: c' });
  assert.ok(
    line.startsWith(
      '::error file=e2e/layout.spec.ts,line=10,title=a%2C b%3A c::',
    ),
  );
  assert.ok(!line.includes('\n'));
  // GitHub unescapes the message back to the same diagnostic text.
  const message = line
    .slice(line.indexOf('::', 2) + 2)
    .replaceAll('%0A', '\n')
    .replaceAll('%0D', '\r')
    .replaceAll('%25', '%');
  assert.equal(message, failureText({ ...failure, title: 'a, b: c' }));
});

// A CI report with retries: the flaky test comes first in file order.
function mixedReport() {
  const failed = (message, line) => ({
    status: 'failed',
    errors: [{ message, location: { file: `/work/e2e/layout.spec.ts`, line } }],
  });
  return {
    suites: [
      {
        title: 'layout.spec.ts',
        file: 'layout.spec.ts',
        specs: [
          {
            title: '간헐적으로 늦는 글꼴',
            file: 'layout.spec.ts',
            line: 3,
            tests: [
              {
                status: 'flaky',
                results: [
                  failed('Expected: 120\nReceived: 118', 5),
                  { status: 'passed' },
                ],
              },
            ],
          },
          {
            title: '왕국 두 개를 나란히 배치',
            file: 'layout.spec.ts',
            line: 20,
            tests: [
              {
                status: 'unexpected',
                results: [
                  failed('Expected: 407.75\nReceived: 69.59', 25),
                  failed('Expected: 407.75\nReceived: 69.60', 25),
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

test('tests that still fail after the retry come before flaky tests', () => {
  const failures = uiFailures(mixedReport());
  assert.deepEqual(
    failures.map(({ title, flaky }) => [title, Boolean(flaky)]),
    [
      ['왕국 두 개를 나란히 배치', false],
      ['간헐적으로 늦는 글꼴', true],
    ],
  );
  // The retry's result is the one reported for a persistent failure.
  assert.match(failures[0].message, /Received: 69\.60/);
  const targets = repairTargets(failures);
  assert.equal(targets.length, 1);
  assert.equal(
    formatFailures(targets),
    'e2e/layout.spec.ts:25 왕국 두 개를 나란히 배치 — Expected: 407.75\nReceived: 69.60',
  );
  assert.match(
    summarizeFailures(targets),
    /^e2e\/layout\.spec\.ts:25 왕국 두 개를 나란히 배치/,
  );
  assert.match(
    failureText(failures[1]),
    /^간헐적으로 늦는 글꼴 — 재시도에서 통과한 flaky 테스트입니다\. 첫 실행 오류: Expected: 120/,
  );
});

test('flaky tests become warning annotations, failures stay errors', () => {
  const [failure, flaky] = uiFailures(mixedReport());
  assert.ok(
    annotation(failure).startsWith(
      '::error file=e2e/layout.spec.ts,line=25,title=왕국',
    ),
  );
  assert.ok(
    annotation(flaky).startsWith(
      '::warning file=e2e/layout.spec.ts,line=5,title=flaky · 간헐적으로 늦는 글꼴::',
    ),
  );
});

test('repair diagnostics retain measurements and assertions across viewports', () => {
  const attachment = json('geometry', {
    detail: Array.from({ length: 200 }, (_, index) => ({ x: index })),
    expectedGap: 7,
    receivedGap: 7,
  });
  const [failure] = uiFailures(measured([attachment]));
  assert.match(failure.attachments, /"expectedGap":7,"receivedGap":7/);
  const failures = [1280, 411, 390, 320].map((width) => ({
    ...failure,
    title: `Viewport ${width}`,
    message: `Expected: 7\nReceived: 7\n${'x'.repeat(900)}`,
  }));
  const text = formatFailures(failures, 1800);
  assert.ok(text.length <= 1800);
  for (const width of [1280, 411, 390, 320])
    assert.match(text, new RegExp(`Viewport ${width} — Expected: 7`));
  assert.equal(text.match(/"receivedGap":7/g)?.length, 4);
});

test('long CI diagnostics keep both assertion values and two measurement attachments', () => {
  const data = { rows: Array(300).fill({ x: 1 }), gap: 7 };
  const [failure] = uiFailures(
    measured([json('before', data), json('after', data)]),
  );
  const text = formatFailures([
    {
      ...failure,
      title: 'viewport '.repeat(20),
      message: `Locator: ${'x'.repeat(700)}\nExpected: < 5.5\nReceived: 7`,
    },
  ]);
  assert.match(text, /Expected: < 5.5\nReceived: 7/);
  assert.match(text, /「before」:.*"gap":7/);
  assert.match(text, /「after」:.*"gap":7/);
  const [arrayFailure] = uiFailures(
    measured([json('array', Array(400).fill(7))]),
  );
  assert.match(arrayFailure.attachments, /: \[7,7.*중 앞부분/);
});

test('short failure reports leave room for longer failures', () => {
  const text = formatFailures(
    [
      { title: 'long', message: 'x'.repeat(800) + 'MARK' + 'x'.repeat(250) },
      { title: 'short', message: 'done' },
    ],
    1000,
  );
  assert.match(text, /MARK/);
  assert.match(text, /\nshort — done$/);
  assert.equal(text.length, 1000);
});
