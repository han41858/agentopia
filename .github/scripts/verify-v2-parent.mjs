// Reuse the pinned engine's sequence decision without granting it write access.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function canCloseParent(
  repo,
  policy,
  key,
  digest,
  number,
  summarize,
) {
  let ready = false;
  const ancestor = '/issues/' + number;
  const readOnly = {
    repo: repo.repo,
    list: repo.list.bind(repo),
    writer: repo.writer.bind(repo),
    ci: repo.ci.bind(repo),
    async call(path, method = 'GET', body, optional) {
      if (method === 'GET') return repo.call(path, method, body, optional);
      if (
        (method === 'POST' && path === ancestor + '/comments') ||
        (method === 'PATCH' && /^\/issues\/comments\/\d+$/.test(path))
      )
        return;
      if (
        method === 'PATCH' &&
        path === ancestor &&
        body?.state === 'closed' &&
        body?.state_reason === 'completed'
      ) {
        ready = true;
        return;
      }
      throw new Error('Unexpected write from sequence verifier');
    },
  };
  await summarize(
    readOnly,
    { ...policy, closeParent: true },
    key,
    digest,
    number,
  );
  return ready;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const number = Number(process.argv[2]);
  const { AI_ENGINE_CHECKOUT, AI_STATE_KEY, GH_TOKEN } = process.env;
  if (
    !Number.isSafeInteger(number) ||
    number <= 0 ||
    !AI_ENGINE_CHECKOUT ||
    !AI_STATE_KEY ||
    !GH_TOKEN
  )
    throw new Error('Missing parent verification configuration');
  const engine = (path) =>
    pathToFileURL(resolve(AI_ENGINE_CHECKOUT, 'src', path)).href;
  const { summarize } = await import(engine('reconcile.ts'));
  const { parsePolicy, hash } = await import(engine('policy.ts'));
  const { GitHub } = await import(engine('github/client.ts'));
  const raw = readFileSync('.github/ai-development.json', 'utf8');
  const policy = parsePolicy(raw);
  if (policy.closeParent !== false)
    throw new Error('Agentopia must own parent completion');
  const repo = new GitHub(policy.repository, GH_TOKEN);
  console.log(
    await canCloseParent(
      repo,
      policy,
      AI_STATE_KEY,
      hash(raw),
      number,
      summarize,
    ),
  );
}
