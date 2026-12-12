import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { config } from './ai-development/config.mjs';

const { OPENAI_API_KEY, AI_CODEX_MODEL, GITHUB_STEP_SUMMARY } = process.env;
if (!OPENAI_API_KEY || !AI_CODEX_MODEL || !GITHUB_STEP_SUMMARY)
  throw new Error(
    'OpenAI 키, Codex 모델 또는 Actions Summary 설정이 없습니다.',
  );

const fixed = [
  'Review synthetic evidence. Return pass only if every inspected check passed.',
  ...Array.from(
    { length: 180 },
    (_, index) =>
      `Rule ${index + 1}: Evaluate the evidence for the matching check before making a decision. Do not infer evidence from a check name.`,
  ),
].join('\n');

const toolSchema = {
  type: 'object',
  properties: { check: { type: 'integer' } },
  required: ['check'],
  additionalProperties: false,
};
const schema = {
  type: 'object',
  properties: { status: { type: 'string', enum: ['pass', 'fail'] } },
  required: ['status'],
  additionalProperties: false,
};

appendFileSync(
  GITHUB_STEP_SUMMARY,
  [
    '## #466 Codex 캐시 실측',
    '',
    'A: #465 기준 `931db777`. B: #465 HEAD `1980e9c`. 두 요청 형식을 합성 입력으로 재현했습니다.',
    '',
    '| 반복 | 형식 | 턴 | 모델 | 전체 입력 | 캐시 입력 | 미캐시 입력 | 최종 검증 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '',
  ].join('\n'),
);

let failed = false;
for (const [round, order] of [
  ['A', 'B'],
  ['B', 'A'],
].entries()) {
  for (const variant of order) {
    // Change the earliest stable text between samples to avoid warming another sample.
    const prefix = `Sample ${randomBytes(12).toString('hex')}\n${fixed}`;
    const input = [{ role: 'user', content: 'Inspect checks 1 through 3.' }];
    if (variant === 'B') input.unshift({ role: 'developer', content: prefix });

    for (let turn = 1; turn <= 4; turn++) {
      const final = turn === 4;
      const guidance = final
        ? 'Return the final structured verdict now.'
        : `Inspect check ${turn} now. Remaining turns: ${5 - turn}.`;
      const body = {
        model: AI_CODEX_MODEL,
        instructions: variant === 'A' ? `${prefix}\n${guidance}` : guidance,
        input,
        store: false,
        max_output_tokens: config.limits.outputTokens,
        reasoning: { effort: config.limits.codexEffort },
        include: ['reasoning.encrypted_content'],
        tools: [
          {
            type: 'function',
            name: 'inspect_check',
            description: 'Read evidence for a synthetic check.',
            parameters: toolSchema,
            strict: true,
          },
        ],
        text: {
          format: {
            type: 'json_schema',
            name: 'verdict',
            schema,
            strict: true,
          },
        },
        ...(final ? { tool_choice: 'none' } : {}),
      };

      try {
        const response = await fetch('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${OPENAI_API_KEY}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) {
          appendFileSync(
            GITHUB_STEP_SUMMARY,
            `| ${round + 1} | ${variant} | ${turn} | HTTP ${response.status} | — | — | — | 실패 |\n`,
          );
          failed = true;
          break;
        }
        const result = await response.json();
        const total = result.usage?.input_tokens;
        const cached = result.usage?.input_tokens_details?.cached_tokens;
        const uncached =
          Number.isInteger(total) && Number.isInteger(cached)
            ? total - cached
            : '—';
        let verdict = '—';
        if (final) {
          verdict = '실패';
          const output = result.output
            ?.flatMap((item) => item.content ?? [])
            .find((item) => item.type === 'output_text');
          try {
            const parsed = JSON.parse(output?.text ?? '');
            if (
              result.status === 'completed' &&
              parsed.status === 'pass' &&
              Object.keys(parsed).length === 1
            )
              verdict = '통과';
          } catch {
            // Missing or malformed structured output stays a failed verdict.
          }
          failed ||= verdict === '실패';
        }
        const model = String(result.model ?? '—').replace(/[^\w.\-]/g, '');
        appendFileSync(
          GITHUB_STEP_SUMMARY,
          `| ${round + 1} | ${variant} | ${turn} | ${model} | ${total ?? '—'} | ${cached ?? '—'} | ${uncached} | ${verdict} |\n`,
        );
        failed ||= !Number.isInteger(total) || !Number.isInteger(cached);
      } catch {
        appendFileSync(
          GITHUB_STEP_SUMMARY,
          `| ${round + 1} | ${variant} | ${turn} | 요청 또는 응답 처리 실패 | — | — | — | 실패 |\n`,
        );
        failed = true;
        break;
      }

      // Replay exactly the same evidence regardless of the model's tentative output.
      if (!final)
        input.push(
          {
            type: 'function_call',
            call_id: `call_check_${turn}`,
            name: 'inspect_check',
            arguments: JSON.stringify({ check: turn }),
          },
          {
            type: 'function_call_output',
            call_id: `call_check_${turn}`,
            output: 'Check passed.',
          },
        );
    }
  }
}

if (failed) process.exitCode = 1;
