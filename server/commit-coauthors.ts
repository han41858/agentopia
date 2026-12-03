import type { Agent } from './model.ts';

export function commitCoauthors(messages: (string | null | undefined)[]) {
  const agents = new Set<Agent>();
  for (const message of messages) {
    if (!message) continue;
    const paragraphs = message
      .replace(/\r\n/g, '\n')
      .trimEnd()
      .split(/\n(?:[ \t]*\n)+/);
    // The subject/body is not evidence. Only a separate, final trailer block is.
    if (paragraphs.length < 2) continue;
    const trailers = paragraphs.at(-1)!.split(/\n(?![ \t])/);
    if (!trailers.every((trailer) => /^[a-z\d-]+[ \t]*:/i.test(trailer)))
      continue;
    for (const trailer of trailers) {
      const identity = /^co-authored-by[ \t]*:[ \t]*([^\n]+)$/i
        .exec(trailer)?.[1]
        .trimEnd();
      if (identity === 'Codex <noreply@openai.com>') agents.add('codex');
      if (identity === 'Claude <noreply@anthropic.com>') agents.add('claude');
    }
  }
  return [...agents];
}
