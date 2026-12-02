import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatFailures, uiFailures } from './ui-report.mjs';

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
