import type { RequestCost } from '../server/github-debug.ts';

const sampleLimit = 8;
const targetLimit = 512;

export class GitHubCostHistory {
  private samples = new Map<string, RequestCost[]>();

  record(
    params: URLSearchParams,
    target: string,
    repeat: boolean | undefined,
    cost: RequestCost,
  ): RequestCost {
    const key = JSON.stringify([
      params.get('repo')?.toLowerCase(),
      params.get('owner')?.toLowerCase(),
      target,
      params.get('number') ?? params.get('subIssues') ?? params.get('reviews'),
      repeat,
    ]);
    const samples = this.samples.get(key) ?? [];
    samples.push(cost);
    if (samples.length > sampleLimit) samples.shift();

    this.samples.delete(key);
    if (this.samples.size >= targetLimit) {
      const oldest = this.samples.keys().next();
      if (!oldest.done) this.samples.delete(oldest.value);
    }
    this.samples.set(key, samples);

    function average(resource: keyof RequestCost) {
      const known = samples.flatMap((sample) => sample[resource] ?? []);
      return known.length
        ? known.reduce((total, value) => total + value, 0) / known.length
        : undefined;
    }
    return {
      coreRequests: average('coreRequests'),
      graphqlPoints: average('graphqlPoints'),
    };
  }
}

let scope = { token: '', history: new GitHubCostHistory() };

export function gitHubCostHistory(token: string) {
  if (scope.token !== token)
    scope = { token, history: new GitHubCostHistory() };
  return scope.history;
}
