function count(value) {
  if (Number.isSafeInteger(value) && value >= 0) return value;
  return undefined;
}

// Only retain numeric usage fields; never copy response content into telemetry.
export function modelUsageFields(usage = {}) {
  const numericEntries = (object) => {
    return Object.entries(object).filter(([, value]) => {
      return count(value) !== undefined;
    });
  };
  const result = Object.fromEntries(numericEntries(usage ?? {}));
  for (const key of [
    'input_tokens_details',
    'output_tokens_details',
    'cache_creation',
  ]) {
    if (usage?.[key] && typeof usage[key] === 'object') {
      result[key] = Object.fromEntries(numericEntries(usage[key]));
    }
  }
  return result;
}

function sum(...values) {
  if (values.some((value) => value === undefined)) return undefined;
  return values.reduce((total, value) => total + value, 0);
}

export function normalizeUsage(agent, usage = {}) {
  const openai = agent === 'codex';
  const input = count(usage.input_tokens);
  const read = count(
    openai
      ? usage.input_tokens_details?.cached_tokens
      : usage.cache_read_input_tokens,
  );
  const write = count(
    openai
      ? usage.input_tokens_details?.cache_write_tokens
      : usage.cache_creation_input_tokens,
  );
  const totalInput = openai ? input : sum(input, read, write);
  const output = count(usage.output_tokens);
  const derivedTotal = sum(totalInput, output);
  let total = derivedTotal;
  if (openai) total = count(usage.total_tokens) ?? derivedTotal;
  return {
    input: totalInput,
    general: openai ? undefined : input,
    read,
    write,
    output,
    reasoning: count(usage.output_tokens_details?.reasoning_tokens),
    total,
    cacheMismatch:
      openai &&
      sum(read, write) !== undefined &&
      input !== undefined &&
      read + write > input,
  };
}

const fields = [
  'input',
  'general',
  'read',
  'write',
  'output',
  'reasoning',
  'total',
];

function safeModel(value) {
  if (typeof value !== 'string') return '미확인';
  if (!/^[A-Za-z0-9_.:/-]{1,150}$/.test(value)) return '미확인';
  return value;
}

function aggregate(rows) {
  const values = Object.fromEntries(
    fields.map((key) => {
      const known = rows.filter((row) => row.normalized[key] !== undefined);
      return [
        key,
        {
          value: known.reduce((total, row) => total + row.normalized[key], 0),
          known: known.length,
          provisional: known.some((row) => !row.complete),
        },
      ];
    }),
  );
  return {
    attempts: rows.length,
    responses: rows.filter((row) => row.hasUsage).length,
    partial: rows.filter((row) => !row.complete || !row.hasUsage).length,
    mismatch: rows.filter((row) => row.normalized.cacheMismatch).length,
    values,
  };
}

function display(value, attempts) {
  if (!value.known) return '미확인';
  return (
    value.value.toLocaleString('en-US') +
    (value.known < attempts ? ' (부분)' : '') +
    (value.provisional ? ' (잠정)' : '')
  );
}

function summaryRow(label, rows) {
  const { attempts, responses, partial, mismatch, values } = aggregate(rows);
  let rate = '미확인';
  if (
    partial === 0 &&
    mismatch === 0 &&
    values.input.known === attempts &&
    values.read.known === attempts &&
    values.input.value > 0 &&
    values.read.value <= values.input.value
  ) {
    const percentage = (values.read.value / values.input.value) * 100;
    rate = percentage.toFixed(1) + '%';
  }
  return [
    label,
    attempts,
    responses,
    partial,
    ...fields.map((key) => display(values[key], attempts)),
    rate,
    mismatch,
  ].join(' | ');
}

export function createModelUsageTracker({ log = console.log } = {}) {
  const rows = [];
  return {
    record({
      agent,
      mode,
      requestedModel,
      responseModel,
      usage,
      complete,
      httpStatus,
      turn,
      attempt,
    }) {
      const raw = modelUsageFields(usage);
      const normalized = normalizeUsage(agent, raw);
      const hasUsage = Object.values(normalized).some((value) => {
        return typeof value === 'number';
      });
      const row = {
        agent,
        mode,
        requestedModel: safeModel(requestedModel),
        responseModel: responseModel ? safeModel(responseModel) : undefined,
        raw,
        normalized,
        hasUsage,
        complete,
        httpStatus,
        turn,
        attempt,
      };
      rows.push(row);
      log(
        JSON.stringify({
          event: 'model_usage_attempt',
          requestSequence: rows.length,
          ...row,
        }),
      );
    },
    summary() {
      const heading = '\n## AI 모델 사용량 (이 Job)\n\n';
      if (!rows.length) return heading + '모델 호출 없음.\n';
      const groups = new Map();
      for (const row of rows) {
        const provider = row.agent === 'codex' ? 'OpenAI' : 'Anthropic';
        const model = row.responseModel ?? row.requestedModel;
        const source = row.responseModel ? '응답' : '요청';
        const role = row.mode === 'review' ? '리뷰' : '개발';
        const label = `${provider} · ${role} · ${model} (${source})`;
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label).push(row);
      }
      const groupRows = Array.from(groups, ([label, group]) => {
        return '| ' + summaryRow(label, group) + ' |';
      });
      return [
        heading.trimEnd(),
        '',
        '| 공급자 · 역할 · 모델 | 요청 시도 | 사용량 확인 | 불완전 시도 | 전체 입력 | 일반 입력 | 캐시 읽기 | 캐시 쓰기 | 출력 | 추론 | 총 토큰 | 적중률 | 캐시 불일치 |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
        ...groupRows,
        '| ' + summaryRow('**전체**', rows) + ' |',
        '',
        '확보된 사용량만 집계합니다. 불완전 시도에는 실패·중단·사용량 미제공 응답이 포함되며, 해당 토큰 합계는 잠정치일 수 있습니다. 강제 종료 시 기록이 누락될 수 있습니다.',
        'OpenAI 일반 입력은 산식 검증 전 미확인입니다. 추론 토큰은 출력에 중복 합산하지 않습니다. 부분 합계는 필드 누락, 잠정 합계는 미완료 응답의 사용량 포함을 의미합니다.',
        '',
      ].join('\n');
    },
  };
}
