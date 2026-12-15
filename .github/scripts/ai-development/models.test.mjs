import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { formatChanges } from './workspace.mjs';
import { config } from './config.mjs';
import { createModels, truncatedEditPaths } from './models.mjs';

for (const agent of ['codex', 'claude']) {
  for (const budget of ['per turn', 'total']) {
    test(`${agent} enforces the ${budget} tool budget before reading more files`, async () => {
      let requests = 0;
      let reads = 0;
      const input = { query: 'model', offset: 0 };
      const count = budget === 'per turn' ? 3 : 2;
      const models = createModels({
        keys: { codex: 'mock', claude: 'mock' },
        modelNames: { codex: 'mock', claude: 'mock' },
        limits: { ...config.limits, toolCallsPerTurn: 2, toolCallsTotal: 3 },
        log: () => {},
        request: async (_, options) => {
          requests++;
          const body = JSON.parse(options.body);
          if (requests > 1) {
            const results =
              agent === 'codex'
                ? body.input
                    .filter((x) => x.type === 'function_call_output')
                    .slice(-count)
                    .map((x) => x.output)
                : body.messages
                    .at(-1)
                    .content.filter((x) => x.type === 'tool_result')
                    .map((x) => x.content);
            assert.equal(results.length, count);
            assert.equal(
              results.filter((x) =>
                x.startsWith(
                  '이번 요청의 읽기 한도에 도달해 실행하지 않았습니다.',
                ),
              ).length,
              budget === 'per turn'
                ? requests === 2
                  ? 1
                  : 2
                : requests === 2
                  ? 0
                  : 1,
            );
          }
          if (requests === 3) {
            assert.equal(body.tool_choice?.type ?? body.tool_choice, 'none');
            const text = JSON.stringify({
              status: 'completed',
              title: '📝 문서: 설명 수정',
              summary: '문서 갱신',
              edits: [{ path: 'README.md', before: 'A', after: 'B' }],
            });
            return Response.json(
              agent === 'codex'
                ? {
                    status: 'completed',
                    output: [
                      {
                        type: 'message',
                        content: [{ type: 'output_text', text }],
                      },
                    ],
                  }
                : {
                    stop_reason: 'end_turn',
                    content: [{ type: 'text', text }],
                  },
            );
          }
          const calls = Array.from({ length: count }, (_, index) =>
            agent === 'codex'
              ? {
                  type: 'function_call',
                  name: 'list_files',
                  arguments: JSON.stringify(input),
                  call_id: String(index),
                }
              : {
                  type: 'tool_use',
                  name: 'list_files',
                  input,
                  id: String(index),
                },
          );
          return Response.json(
            agent === 'codex'
              ? { status: 'completed', output: calls }
              : { stop_reason: 'tool_use', content: calls },
          );
        },
      });
      const result = await models.run({
        agent,
        mode: 'development',
        instructions: 'Inspect source.',
        context: 'Test',
        inspect: () => {
          reads++;
          return 'server/model.ts';
        },
      });
      assert.equal(result.status, 'completed');
      assert.equal(requests, 3);
      assert.equal(reads, 3);
    });
  }
}

test('Claude replays the complete streamed signature and stable system prompt on tool continuation', async () => {
  let first;
  const models = createModels({
    keys: { claude: 'mock' },
    modelNames: { claude: 'mock' },
    log: () => {},
    request: async (_, options) => {
      const body = JSON.parse(options.body);
      if (first) {
        assert.deepEqual(body.system, first.system);
        assert.deepEqual(body.messages[1].content[0], {
          type: 'thinking',
          thinking: 'test',
          signature: 'first-second',
        });
        return Response.json({
          stop_reason: 'end_turn',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                status: 'pass',
                summary: '검토 완료',
                findings: [],
              }),
            },
          ],
        });
      }
      first = body;
      const events = [
        { type: 'message_start', message: {} },
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'thinking', thinking: '' },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: 'test' },
        },
        ...['first-', 'second'].map((signature) => ({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'signature_delta', signature },
        })),
        { type: 'content_block_stop', index: 0 },
        {
          type: 'content_block_start',
          index: 1,
          content_block: {
            type: 'tool_use',
            name: 'list_files',
            id: 'tool',
            input: { query: 'src', offset: 0 },
          },
        },
        { type: 'content_block_stop', index: 1 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
        { type: 'message_stop' },
      ];
      return new Response(
        events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    },
  });
  const review = await models.run({
    agent: 'claude',
    mode: 'review',
    instructions: 'Review',
    context: 'Test',
    inspect: () => 'src/file.ts',
  });
  assert.equal(review.status, 'pass');
});

test('Claude caches the fixed prefix and the growing conversation without altering sent content', async () => {
  const bodies = [];
  const models = createModels({
    keys: { claude: 'mock' },
    modelNames: { claude: 'mock' },
    limits: { ...config.limits, reviewTurns: 4 },
    log: () => {},
    request: async (_, options) => {
      bodies.push(JSON.parse(options.body));
      const final = bodies.length === 3;
      return Response.json({
        stop_reason: final ? 'end_turn' : 'tool_use',
        content: final
          ? [
              {
                type: 'text',
                text: JSON.stringify({
                  status: 'pass',
                  summary: '검토 완료',
                  findings: [],
                }),
              },
            ]
          : [
              {
                type: 'tool_use',
                name: 'list_files',
                id: `tool-${bodies.length}`,
                input: { query: 'src', offset: 0 },
              },
            ],
      });
    },
  });
  const review = await models.run({
    agent: 'claude',
    mode: 'review',
    instructions: 'Review',
    context: 'Test',
    inspect: () => 'src/file.ts',
  });
  assert.equal(review.status, 'pass');
  assert.equal(bodies.length, 3);
  const cache = { type: 'ephemeral' };
  for (const [index, body] of bodies.entries()) {
    // One explicit breakpoint ends the fixed tools and system prefix.
    assert.equal(body.system.length, 1);
    assert.deepEqual(Object.keys(body.system[0]).sort(), [
      'cache_control',
      'text',
      'type',
    ]);
    assert.deepEqual(body.system[0].cache_control, cache);
    assert.deepEqual(body.system, bodies[0].system);
    assert.deepEqual(body.tools, bodies[0].tools);
    assert.equal(
      body.tools.some((tool) => 'cache_control' in tool),
      false,
    );
    assert.equal(
      JSON.stringify(body.messages).includes('cache_control'),
      false,
    );
    // Earlier messages reappear unchanged as the prefix of the next request.
    if (index)
      assert.deepEqual(
        body.messages.slice(0, bodies[index - 1].messages.length),
        bodies[index - 1].messages,
      );
  }
  // Exploration turns cache the conversation; the forced result turn only reads the fixed prefix.
  assert.deepEqual(bodies[0].cache_control, cache);
  assert.equal(bodies[0].tool_choice, undefined);
  assert.deepEqual(bodies[1].cache_control, cache);
  assert.equal(bodies[1].tool_choice, undefined);
  assert.equal('cache_control' in bodies[2], false);
  assert.deepEqual(bodies[2].tool_choice, { type: 'none' });
});

test('Codex keeps the fixed instructions as an unchanged input prefix and sends only turn guidance as instructions', async () => {
  const bodies = [];
  const models = createModels({
    keys: { codex: 'mock' },
    modelNames: { codex: 'mock' },
    limits: { ...config.limits, reviewTurns: 4 },
    log: () => {},
    request: async (_, options) => {
      bodies.push(JSON.parse(options.body));
      const final = bodies.length === 3;
      return Response.json({
        status: 'completed',
        output: final
          ? [
              {
                type: 'message',
                content: [
                  {
                    type: 'output_text',
                    text: JSON.stringify({
                      status: 'pass',
                      summary: '검토 완료',
                      findings: [],
                    }),
                  },
                ],
              },
            ]
          : [
              {
                type: 'function_call',
                name: 'list_files',
                call_id: `call-${bodies.length}`,
                arguments: JSON.stringify({ query: 'src', offset: 0 }),
              },
            ],
      });
    },
  });
  const review = await models.run({
    agent: 'codex',
    mode: 'review',
    instructions: 'Review',
    context: 'Test',
    inspect: () => 'src/file.ts',
  });
  assert.equal(review.status, 'pass');
  assert.equal(bodies.length, 3);
  for (const [index, body] of bodies.entries()) {
    assert.equal(body.input[0].role, 'developer');
    assert.match(body.input[0].content, /^Review\n.*findings는 최대 6건/s);
    assert.deepEqual(body.input[1], { role: 'user', content: 'Test' });
    assert.deepEqual(body.tools, bodies[0].tools);
    // The fixed part is not repeated in the per-turn instructions.
    assert.doesNotMatch(body.instructions, /findings는 최대 6건/);
    // Earlier input reappears unchanged as the prefix of the next request.
    if (index)
      assert.deepEqual(
        body.input.slice(0, bodies[index - 1].input.length),
        bodies[index - 1].input,
      );
  }
  assert.match(
    bodies[0].instructions,
    /^이번 요청을 포함해 남은 API 요청은 4회/,
  );
  assert.match(
    bodies[1].instructions,
    /^이번 요청을 포함해 남은 API 요청은 3회/,
  );
  assert.match(bodies[2].instructions, /^이제 지정된 형식으로 최종 결과를/);
  assert.equal(bodies[2].tool_choice, 'none');
});

test('Claude corrects an invalid review using the same evidence before publication', async () => {
  let requests = 0;
  const models = createModels({
    keys: { claude: 'mock' },
    modelNames: { claude: 'mock' },
    log: () => {},
    request: async (_, options) => {
      requests++;
      const body = JSON.parse(options.body);
      if (requests === 2) {
        assert.equal(body.tool_choice.type, 'none');
        assert.match(body.messages.at(-1).content, /검증 오류/);
      }
      return Response.json({
        stop_reason: 'end_turn',
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              status: 'pass',
              findings: [],
              summary: requests === 1 ? '' : '검토를 완료했습니다.',
            }),
          },
        ],
      });
    },
  });
  const review = await models.run({
    agent: 'claude',
    mode: 'review',
    context: 'Test',
    instructions: 'Review',
    inspect: () => '',
  });
  assert.equal(review.status, 'pass');
  assert.equal(requests, 2);
});

for (const correctionValid of [true, false]) {
  test(`Codex review allows one correction (valid: ${correctionValid})`, async () => {
    let requests = 0;
    let priorOutput;
    const models = createModels({
      keys: { codex: 'mock' },
      modelNames: { codex: 'mock' },
      log: () => {},
      request: async (_, options) => {
        const body = JSON.parse(options.body);
        requests++;
        assert.match(body.input[0].content, /findings는 최대 6건/);
        if (requests === 2) {
          assert.equal(body.tool_choice, 'none');
          assert.deepEqual(body.input.slice(2, -1), priorOutput);
          assert.match(
            body.input.at(-1).content,
            /같은 근거와 판정.*검증 오류:/,
          );
        }
        const text = JSON.stringify({
          status: 'pass',
          findings: [],
          summary:
            correctionValid && requests === 2 ? '검토 완료' : 'a'.repeat(1000),
        });
        priorOutput = [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text }],
          },
        ];
        return Response.json({ status: 'completed', output: priorOutput });
      },
    });
    const result = models.run({
      agent: 'codex',
      mode: 'review',
      context: 'Test',
      instructions: 'Review',
      inspect: () => '',
    });
    if (correctionValid) assert.equal((await result).status, 'pass');
    else await assert.rejects(result);
    assert.equal(requests, 2);
  });
}

for (const status of ['needs_human', 'completed']) {
  test(`placeholder blocker requests clarification and preserves the stop on ${status}`, async () => {
    let calls = 0;
    const models = createModels({
      keys: { claude: 'mock' },
      modelNames: { claude: 'mock' },
      log: () => {},
      request: async (_, options) => {
        calls++;
        if (calls === 2)
          assert.equal(JSON.parse(options.body).tool_choice.type, 'none');
        return Response.json({
          stop_reason: 'end_turn',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                status: calls === 1 ? 'needs_human' : status,
                summary: calls === 1 ? '...' : '재현 조건을 알려 주세요.',
                title: '',
                edits: [],
              }),
            },
          ],
        });
      },
    });
    const result = await models.run({
      agent: 'claude',
      mode: 'development',
      instructions: 'Develop',
      context: 'Test',
      inspect: () => '',
    });
    assert.equal(calls, 2);
    assert.equal(result.status, 'needs_human');
    assert.match(
      result.summary,
      status === 'needs_human' ? /재현 조건/ : /중단 사유/,
    );
    assert.deepEqual(result.edits, []);
  });
}

for (const mode of ['development', 'review']) {
  for (const outcome of ['network', 'max_tokens', 'explained']) {
    test(`${mode} retains human decision after ${outcome} clarification`, async () => {
      let calls = 0;
      const models = createModels({
        keys: { claude: 'mock' },
        modelNames: { claude: 'mock' },
        log: () => {},
        request: async () => {
          calls++;
          if (calls === 2 && outcome === 'network') throw Error('offline');
          const result = {
            status: 'needs_human',
            summary: calls === 1 ? '…' : '대상 브랜치를 확인해 주세요.',
            ...(mode === 'review'
              ? { findings: [] }
              : { title: '', edits: [] }),
          };
          return Response.json({
            stop_reason:
              calls === 2 && outcome === 'max_tokens'
                ? 'max_tokens'
                : 'end_turn',
            content: [{ type: 'text', text: JSON.stringify(result) }],
          });
        },
      });
      const result = await models.run({
        agent: 'claude',
        mode,
        instructions: 'Verify',
        context: 'Test',
        inspect: () => '',
      });
      assert.equal(calls, 2);
      assert.equal(result.status, 'needs_human');
      assert.match(
        result.summary,
        outcome === 'explained' ? /브랜치/ : /중단 사유/,
      );
      assert.deepEqual(mode === 'review' ? result.findings : result.edits, []);
    });
  }
}

for (const [agent, summary, count, diagnostic, retryValid] of [
  ['claude', ' ', 1, /요약이 비어/, true],
  ['codex', '가'.repeat(1201), 1, /1201\/1200/, true],
  ['claude', '수정', 2, /2\/1/, false],
]) {
  test(`${agent} development corrects invalid output once: ${diagnostic}`, async () => {
    let calls = 0;
    const models = createModels({
      keys: { [agent]: 'mock' },
      modelNames: { [agent]: 'mock' },
      limits: { ...config.limits, edits: 1 },
      log: () => {},
      request: async (_, options) => {
        calls++;
        const body = JSON.parse(options.body);
        assert.match(
          body.input?.[0].content ?? body.system[0].text,
          /편집은 최대 1건/,
        );
        if (calls === 2) {
          assert.equal(
            body.tool_choice?.type ?? body.tool_choice ?? 'auto',
            count > 1 ? 'auto' : 'none',
          );
          assert.match(
            (body.input ?? body.messages).at(-1).content,
            diagnostic,
          );
        }
        const valid = calls === 2 && retryValid;
        const text = JSON.stringify({
          status: 'completed',
          title: '🐛 화면: 팝업 수정',
          summary: valid ? '팝업을 수정했습니다.' : summary,
          edits: Array(valid ? 1 : count).fill({
            path: 'src/example.ts',
            before: 'a',
            after: 'b',
          }),
        });
        return Response.json(
          agent === 'codex'
            ? {
                status: 'completed',
                output: [
                  { type: 'message', content: [{ type: 'output_text', text }] },
                ],
              }
            : { stop_reason: 'end_turn', content: [{ type: 'text', text }] },
        );
      },
    });
    const result = models.run({
      agent,
      mode: 'development',
      instructions: 'Develop',
      context: 'Test',
      inspect: () => '',
    });
    if (retryValid) assert.equal((await result).edits.length, 1);
    else await assert.rejects(result, diagnostic);
    assert.equal(calls, 2);
  });
}

for (const [summary, repeat] of [
  ['(중간 확인 단계)', false],
  ['progress', true],
  ['in_progress', false],
]) {
  test(`Claude preserves a human stop when clarifying ${summary} (repeated: ${repeat})`, async () => {
    let calls = 0;
    const models = createModels({
      keys: { claude: 'mock' },
      modelNames: { claude: 'mock' },
      log: () => {},
      request: async (_, options) => {
        calls++;
        if (calls === 2)
          assert.deepEqual(JSON.parse(options.body).tool_choice, {
            type: 'none',
          });
        const result =
          calls === 1 || repeat
            ? {
                status: 'needs_human',
                summary,
                findings: [],
              }
            : { status: 'pass', summary: '검토 완료', findings: [] };
        return Response.json({
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify(result) }],
        });
      },
    });
    const result = await models.run({
      agent: 'claude',
      mode: 'review',
      instructions: 'Review',
      context: 'Test',
      inspect: () => '',
    });
    assert.equal(calls, 2);
    assert.equal(result.status, 'needs_human');
  });
}

for (const correctedVerdict of ['pass', 'changes_requested']) {
  test(`Claude keeps review findings during the reserved correction: ${correctedVerdict}`, async () => {
    const finding = {
      path: 'src/example.ts',
      line: 3,
      defect: '조건 누락',
      impact: '갱신 중단',
      evidence: '빈 목록에서 종료',
      fix: '빈 목록 처리',
    };
    let calls = 0;
    const models = createModels({
      keys: { claude: 'mock' },
      modelNames: { claude: 'mock' },
      limits: { ...config.limits, reviewTurns: 3 },
      log: () => {},
      request: async (_, options) => {
        calls++;
        const body = JSON.parse(options.body);
        if (calls === 1) {
          assert.equal(body.tool_choice, undefined);
          return Response.json({
            stop_reason: 'tool_use',
            content: [
              {
                type: 'tool_use',
                id: 'diff',
                name: 'read_diff',
                input: { line: 1 },
              },
            ],
          });
        }
        assert.equal(body.tool_choice.type, 'none');
        if (calls === 2)
          assert.match(body.messages.at(-1).content.at(-1).text, /최종 결과/);
        if (calls === 3)
          assert.match(body.messages.at(-1).content, /pass에 지적 사항/);
        const result = {
          status: calls === 2 ? 'pass' : correctedVerdict,
          summary: '검토 결과',
          findings: calls === 3 && correctedVerdict === 'pass' ? [] : [finding],
        };
        return Response.json({
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify(result) }],
        });
      },
    });
    const result = models.run({
      agent: 'claude',
      mode: 'review',
      instructions: 'Review',
      context: 'Test',
      inspect: () => 'diff',
    });
    if (correctedVerdict === 'pass')
      await assert.rejects(result, /승인으로 변경/);
    else assert.deepEqual((await result).findings, [finding]);
    assert.equal(calls, 3);
  });
}

for (const [agent, mode] of [
  ['codex', 'development'],
  ['claude', 'review'],
]) {
  test(`${agent} reserves a read and a verdict when UI evidence is missing at the exploration limit`, async () => {
    const path = 'e2e/kingdom.spec.ts';
    const reads = [];
    let calls = 0;
    const models = createModels({
      keys: { [agent]: 'mock' },
      modelNames: { [agent]: 'mock' },
      limits: { ...config.limits, turns: 4, reviewTurns: 4, toolCallsTotal: 2 },
      log: () => {},
      request: async (_, options) => {
        calls++;
        const body = JSON.parse(options.body);
        const codex = agent === 'codex';
        if (calls === 1 || calls === 3) {
          assert.equal(body.tool_choice, undefined);
          if (calls === 3)
            assert.match(
              (body.input ?? body.messages).at(-1).content,
              /e2e\/kingdom\.spec\.ts/,
            );
          const args = { path: calls === 1 ? 'src/view.ts' : path, line: 1 };
          return Response.json(
            codex
              ? {
                  status: 'completed',
                  output: [
                    {
                      type: 'function_call',
                      call_id: 'read' + calls,
                      name: 'read_file',
                      arguments: JSON.stringify(args),
                    },
                  ],
                }
              : {
                  stop_reason: 'tool_use',
                  content: [
                    {
                      type: 'tool_use',
                      id: 'read' + calls,
                      name: 'read_file',
                      input: args,
                    },
                  ],
                },
          );
        }
        assert.equal(codex ? body.tool_choice : body.tool_choice.type, 'none');
        const text = JSON.stringify(
          mode === 'review'
            ? { status: 'pass', summary: '검토 완료', findings: [] }
            : {
                status: 'completed',
                summary: '화면 수정',
                title: '🐛 화면: 표시 수정',
                edits: [{ path: 'src/view.ts', before: 'a', after: 'b' }],
              },
        );
        return Response.json(
          codex
            ? {
                status: 'completed',
                output: [
                  { type: 'message', content: [{ type: 'output_text', text }] },
                ],
              }
            : { stop_reason: 'end_turn', content: [{ type: 'text', text }] },
        );
      },
    });
    const result = await models.run({
      agent,
      mode,
      instructions: 'Check',
      context: 'Test',
      missingUiSpec: () => (reads.includes(path) ? '' : path),
      inspect: (_, input) => {
        reads.push(input.path);
        return '1: test';
      },
    });
    assert.equal(result.status, mode === 'review' ? 'pass' : 'completed');
    assert.deepEqual(reads, ['src/view.ts', path]);
    assert.equal(calls, 4);
  });

  test(`${agent} cannot finish UI changes after ignoring the spec read reminder`, async () => {
    let calls = 0;
    const models = createModels({
      keys: { [agent]: 'mock' },
      modelNames: { [agent]: 'mock' },
      log: () => {},
      request: async (_, options) => {
        calls++;
        const body = JSON.parse(options.body);
        if (calls === 2)
          assert.match(
            (body.input ?? body.messages).at(-1).content,
            /read_file/,
          );
        const text = JSON.stringify(
          mode === 'review'
            ? { status: 'pass', summary: '검토 완료', findings: [] }
            : {
                status: 'completed',
                summary: '화면 수정',
                title: '🐛 화면: 표시 수정',
                edits: [{ path: 'src/view.ts', before: 'a', after: 'b' }],
              },
        );
        return Response.json(
          agent === 'codex'
            ? {
                status: 'completed',
                output: [
                  { type: 'message', content: [{ type: 'output_text', text }] },
                ],
              }
            : { stop_reason: 'end_turn', content: [{ type: 'text', text }] },
        );
      },
    });
    const result = await models.run({
      agent,
      mode,
      instructions: 'Check',
      context: 'Test',
      missingUiSpec: () => 'e2e/kingdom.spec.ts',
    });
    assert.equal(result.status, 'needs_human');
    assert.match(result.summary, /e2e\/kingdom\.spec\.ts/);
    assert.equal(calls, 2);
  });

  for (const found of [true, false]) {
    test(`${agent} gets the spec page from the harness after ignoring the reminder (found: ${found})`, async () => {
      let calls = 0;
      let served = false;
      const provided = [];
      const types = [];
      const models = createModels({
        keys: { [agent]: 'mock' },
        modelNames: { [agent]: 'mock' },
        log: () => {},
        usageTracker: {
          record: ({ correction }) => types.push(correction),
        },
        request: async (_, options) => {
          calls++;
          const body = JSON.parse(options.body);
          if (calls === 3) {
            const last = (body.input ?? body.messages).at(-1).content;
            assert.match(
              typeof last === 'string' ? last : JSON.stringify(last),
              /12: await expect\(palace\)/,
            );
            assert.equal(
              agent === 'codex' ? body.tool_choice : body.tool_choice.type,
              'none',
            );
          }
          const text = JSON.stringify(
            mode === 'review'
              ? { status: 'pass', summary: '검토 완료', findings: [] }
              : {
                  status: 'completed',
                  summary: '판정 수정',
                  title: '🐛 왕궁: 판정 수정',
                  edits: [
                    { path: 'server/health.ts', before: 'a', after: 'b' },
                  ],
                },
          );
          return Response.json(
            agent === 'codex'
              ? {
                  status: 'completed',
                  output: [
                    {
                      type: 'message',
                      content: [{ type: 'output_text', text }],
                    },
                  ],
                }
              : { stop_reason: 'end_turn', content: [{ type: 'text', text }] },
          );
        },
      });
      const result = await models.run({
        agent,
        mode,
        instructions: 'Check',
        context: 'Test',
        missingUiSpec: () => (served ? '' : '변경 동작에 해당하는 테스트'),
        provideUiSpec: (paths) => {
          provided.push(paths);
          if (!found) return null;
          served = true;
          return {
            path: 'e2e/kingdom.spec.ts',
            line: 12,
            page: '12: await expect(palace).toBeVisible();',
          };
        },
      });
      assert.deepEqual(provided, [
        mode === 'review' ? undefined : ['server/health.ts'],
      ]);
      // The reminder and the served page are told apart from ordinary turns
      // in the usage records.
      assert.deepEqual(
        types,
        [undefined, 'ui_spec', 'ui_spec'].slice(0, found ? 3 : 2),
      );
      if (found) {
        assert.equal(result.status, mode === 'review' ? 'pass' : 'completed');
        assert.equal(calls, 3);
      } else {
        assert.equal(result.status, 'needs_human');
        assert.match(result.summary, /자동으로 제공할 관련 테스트 구간을 찾지/);
        assert.equal(calls, 2);
      }
    });
  }
}

for (const outcome of [
  'valid',
  'malformed',
  'syntax',
  'last-turn',
  'empty',
  'refusal',
]) {
  test(`Codex classifies development output and bounds JSON correction: ${outcome}`, async () => {
    let calls = 0;
    const log = [];
    const models = createModels({
      keys: { codex: 'mock' },
      modelNames: { codex: 'mock' },
      limits: { ...config.limits, turns: outcome === 'last-turn' ? 1 : 4 },
      log: (line) => log.push(JSON.parse(line)),
      request: async (_, options) => {
        calls++;
        if (calls === 2) {
          const body = JSON.parse(options.body);
          assert.equal(body.tool_choice, 'none');
          assert.match(body.input.at(-1).content, /JSON을 교정/);
        }
        const text =
          outcome === 'empty'
            ? ' '
            : calls === 1 || outcome === 'malformed'
              ? '{"status":'
              : JSON.stringify({
                  status: 'completed',
                  title: '🐛 화면: 문법 수정',
                  summary: '화면을 수정했습니다.',
                  edits: [
                    {
                      path: 'src/view.css',
                      before: null,
                      after:
                        outcome === 'syntax'
                          ? '.map{color:red'
                          : '.map{color:red}',
                    },
                  ],
                });
        return Response.json({
          status: 'completed',
          output: [
            {
              type: 'message',
              content:
                outcome === 'refusal'
                  ? [{ type: 'refusal', refusal: 'private reason' }]
                  : [{ type: 'output_text', text }],
            },
          ],
        });
      },
    });
    const result = models.run({
      agent: 'codex',
      mode: 'development',
      instructions: 'Develop',
      context: 'Test',
      prepareChanges: (edits) =>
        formatChanges(
          edits.map(({ path, after }) => ({ path, text: after })),
          { files: new Map() },
        ),
    });
    if (outcome === 'valid') {
      assert.equal((await result).status, 'completed');
    } else {
      const reason = {
        malformed: /유효한 JSON/,
        syntax: /문법을 해석하지/,
        'last-turn': /유효한 JSON/,
        empty: /결과가 비어/,
        refusal: /결과 제공을 거부/,
      }[outcome];
      await assert.rejects(result, (error) => {
        assert.match(error.message, reason);
        assert.doesNotMatch(inspect(error), /\.map\{color:red/);
        return true;
      });
    }
    const corrected = ['valid', 'malformed', 'syntax'].includes(outcome);
    assert.equal(calls, outcome === 'syntax' ? 3 : corrected ? 2 : 1);
    assert.equal(
      log.at(-1).correction,
      outcome === 'syntax' ? 'edits' : corrected ? 'json' : undefined,
    );
    assert.ok(!JSON.stringify(log).includes('private reason'));
  });
}

test('returns async parser diagnostics to the developer once before publishing changes', async () => {
  let calls = 0;
  const path = 'src/view.css';
  const log = [];
  const models = createModels({
    keys: { codex: 'mock' },
    modelNames: { codex: 'mock' },
    log: (line) => log.push(JSON.parse(line)),
    request: async (_, options) => {
      calls++;
      if (calls === 2) {
        const note = JSON.parse(options.body).input.at(-1).content;
        assert.match(note, /src\/view\.css:1:/);
        assert.match(note, /참고 자료.*\[1,"\.map\{color:red"\]/);
      }
      const result = {
        status: 'completed',
        title: '🐛 화면: 문법 수정',
        summary: '화면을 수정했습니다.',
        edits: [
          {
            path,
            before: null,
            after: calls === 1 ? '.map{color:red' : '.map{color:red}',
          },
        ],
      };
      return Response.json({
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [{ type: 'output_text', text: JSON.stringify(result) }],
          },
        ],
      });
    },
  });
  const result = await models.run({
    agent: 'codex',
    mode: 'development',
    instructions: 'Develop',
    context: 'Test',
    prepareChanges: (edits) =>
      formatChanges(
        edits.map(({ path, after }) => ({ path, text: after })),
        { files: new Map() },
      ),
  });
  assert.equal(calls, 2);
  assert.equal(log.at(-1).correction, 'edits');
  assert.ok(!JSON.stringify(log).includes('.map{color:red'));
  assert.deepEqual(result.changes, [
    { path, text: '.map {\n  color: red;\n}\n' },
  ]);
});

test('partial development edits never reach preparation', async () => {
  let calls = 0;
  const editsPrepared = [];
  const models = createModels({
    keys: { claude: 'mock' },
    modelNames: { claude: 'mock' },
    log: () => {},
    request: async () => {
      calls++;
      const result = {
        status: calls === 1 ? 'in_progress' : 'completed',
        title: '📝 문서: 안내 수정',
        summary: '검토',
        edits: [
          {
            path: 'README.md',
            before: 'A',
            after: calls === 1 ? 'partial' : 'final',
          },
        ],
      };
      return Response.json({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(result) }],
      });
    },
  });
  await models.run({
    agent: 'claude',
    mode: 'development',
    instructions: 'Develop',
    context: 'Test',
    inspect: () => '',
    prepareChanges: (edits) => editsPrepared.push(...edits),
  });
  assert.equal(calls, 2);
  assert.deepEqual(
    editsPrepared.map((edit) => edit.after),
    ['final'],
  );
});

test('development timeout is distinguishable from an unclassified transport failure', async () => {
  const models = createModels({
    keys: { codex: 'fixture', claude: 'fixture' },
    modelNames: { codex: 'mock', claude: 'mock' },
    limits: { ...config.limits, requestTimeout: 10 },
    log: () => {},
    request: async (_url, options) => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      options.signal.throwIfAborted();
    },
  });
  await assert.rejects(
    models.run({
      agent: 'codex',
      mode: 'development',
      instructions: '검증',
      context: 'fixture',
      inspect: () => '',
    }),
    (error) => error.requestTimedOut === true,
  );
});

for (const agent of ['codex', 'claude']) {
  for (const outcome of ['repaired', 'limit']) {
    test(`${agent} returns isolated check failures to the same conversation: ${outcome}`, async () => {
      let calls = 0;
      let checks = 0;
      const diagnostic =
        "e2e/layout.spec.ts:7 타입 검사 — TS2339: Property 'remove' does not exist on type 'Node'.";
      const failingSource = 'e2e/layout.spec.ts:7\n7: node.remove();';
      const types = [];
      const models = createModels({
        keys: { [agent]: 'mock' },
        modelNames: { [agent]: 'mock' },
        log: () => {},
        usageTracker: {
          record: ({ correction }) => types.push(correction),
        },
        request: async (_, options) => {
          calls++;
          const body = JSON.parse(options.body);
          if (calls > 1) {
            const history = agent === 'codex' ? body.input : body.messages;
            const note = history.at(-1).content;
            const text = typeof note === 'string' ? note : note[0].text;
            assert.match(text, /게시 전 격리 검사\(타입 검사\)/);
            assert.ok(text.includes(JSON.stringify(diagnostic)));
            // The first check carries the failing source; the second does not.
            assert.equal(text.includes(failingSource), calls === 2);
          }
          const text = JSON.stringify({
            status: 'completed',
            title: '🐛 화면: 테스트 수정',
            summary: '테스트를 수정했습니다.',
            edits: [
              { path: 'e2e/layout.spec.ts', before: 'A', after: `B${calls}` },
            ],
          });
          return Response.json(
            agent === 'codex'
              ? {
                  status: 'completed',
                  output: [
                    {
                      type: 'message',
                      content: [{ type: 'output_text', text }],
                    },
                  ],
                }
              : { stop_reason: 'end_turn', content: [{ type: 'text', text }] },
          );
        },
      });
      const result = await models.run({
        agent,
        mode: 'development',
        instructions: 'Develop',
        context: 'Test',
        prepareChanges: (edits) =>
          edits.map(({ path, after }) => ({ path, text: after })),
        checkChanges: async () => {
          checks++;
          return outcome === 'repaired' && checks === 2
            ? null
            : {
                summary: '타입 검사',
                diagnostic,
                headline: diagnostic,
                ...(checks === 1 ? { source: failingSource } : {}),
              };
        },
      });
      // Requests answering a failed check are not counted as ordinary turns.
      assert.equal(types[0], undefined);
      assert.ok(types.length > 1);
      for (const type of types.slice(1))
        assert.equal(type, 'prepublish_repair');
      if (outcome === 'repaired') {
        assert.equal(result.status, 'completed');
        assert.deepEqual(result.changes, [
          { path: 'e2e/layout.spec.ts', text: 'B2' },
        ]);
        assert.equal(calls, 2);
      } else {
        assert.equal(result.status, 'needs_human');
        assert.deepEqual(result.edits, []);
        assert.match(result.summary, /수정 2\/2회.*TS2339/);
        assert.equal(calls, 1 + config.limits.prepublishRepairs);
        assert.equal(checks, calls);
      }
    });
  }
}

for (const agent of ['codex', 'claude']) {
  test(`${agent} keeps isolated check repairs after a result correction`, async () => {
    let calls = 0;
    let checks = 0;
    const diagnostic = 'e2e/dialogs.spec.ts:1766 상세 창 — Expected: "stopped"';
    const reply = (text) =>
      Response.json(
        agent === 'codex'
          ? {
              status: 'completed',
              output: [
                { type: 'message', content: [{ type: 'output_text', text }] },
              ],
            }
          : { stop_reason: 'end_turn', content: [{ type: 'text', text }] },
      );
    const models = createModels({
      keys: { [agent]: 'mock' },
      modelNames: { [agent]: 'mock' },
      log: () => {},
      request: async (_, options) => {
        calls++;
        const body = JSON.parse(options.body);
        const history = agent === 'codex' ? body.input : body.messages;
        const note = history.at(-1).content;
        const text = typeof note === 'string' ? note : note.at(-1).text;
        // The first answer is not JSON, so the second call is a correction.
        if (calls === 1) return reply('결과 형식이 아닙니다.');
        if (calls === 3) assert.match(text, /게시 전 격리 검사/);
        return reply(
          JSON.stringify({
            status: 'completed',
            title: '🐛 화면: 테스트 수정',
            summary: '테스트를 수정했습니다.',
            edits: [
              { path: 'e2e/dialogs.spec.ts', before: 'A', after: `B${calls}` },
            ],
          }),
        );
      },
    });
    const result = await models.run({
      agent,
      mode: 'development',
      instructions: 'Develop',
      context: 'Test',
      prepareChanges: (edits) =>
        edits.map(({ path, after }) => ({ path, text: after })),
      checkChanges: async () => {
        checks++;
        return checks === 2
          ? null
          : { summary: 'UI 테스트', diagnostic, headline: diagnostic };
      },
    });
    assert.equal(result.status, 'completed');
    assert.deepEqual(result.changes, [
      { path: 'e2e/dialogs.spec.ts', text: 'B3' },
    ]);
    assert.equal(calls, 3);
    assert.equal(checks, 2);
  });
}

for (const agent of ['codex', 'claude']) {
  test(`${agent} does not grant a second format correction during check repairs`, async () => {
    let calls = 0;
    let checks = 0;
    const reply = (text) =>
      Response.json(
        agent === 'codex'
          ? {
              status: 'completed',
              output: [
                { type: 'message', content: [{ type: 'output_text', text }] },
              ],
            }
          : { stop_reason: 'end_turn', content: [{ type: 'text', text }] },
      );
    const models = createModels({
      keys: { [agent]: 'mock' },
      modelNames: { [agent]: 'mock' },
      log: () => {},
      request: async () => {
        calls++;
        // Invalid JSON, a valid correction, then invalid JSON in the repair.
        if (calls !== 2) return reply('결과 형식이 아닙니다.');
        return reply(
          JSON.stringify({
            status: 'completed',
            title: '🐛 화면: 테스트 수정',
            summary: '테스트를 수정했습니다.',
            edits: [{ path: 'e2e/dialogs.spec.ts', before: 'A', after: 'B' }],
          }),
        );
      },
    });
    await assert.rejects(
      models.run({
        agent,
        mode: 'development',
        instructions: 'Develop',
        context: 'Test',
        prepareChanges: (edits) =>
          edits.map(({ path, after }) => ({ path, text: after })),
        checkChanges: async () => {
          checks++;
          return { summary: 'UI 테스트', diagnostic: 'x', headline: 'x' };
        },
      }),
      /유효한 JSON/,
    );
    assert.equal(calls, 3);
    assert.equal(checks, 1);
  });
}

test('lists the files a truncated development result named', () => {
  const text =
    '{"status":"completed","edits":[{"path":"src/a.ts","before":"x"},{"path":"src/a.ts"},{"path":"/etc/passwd"},{"path":"docs/../secret.md"},{"path":"README.md","bef';
  for (const output of [
    [{ type: 'text', text }],
    [{ type: 'message', content: [{ type: 'output_text', text }] }],
  ])
    assert.deepEqual(truncatedEditPaths(output), ['src/a.ts', 'README.md']);
  assert.deepEqual(truncatedEditPaths(undefined), []);
});
