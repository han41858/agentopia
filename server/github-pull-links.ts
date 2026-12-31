import { latestOpinion, reviewOpinion } from './activity.ts';
import type { PullActivity } from './activity.ts';
import { linkedPullIssues, pullActor } from './model.ts';
import type { Pull, PullLinks, Region } from './model.ts';
import {
  GitHubError,
  githubGraphqlResult,
  graphqlCostField,
  requireGraphqlData,
} from './github-client.ts';
import { commitCoauthors } from './commit-coauthors.ts';

export type Login = { login: string; __typename?: string };

export type NativeDiscussion = {
  totalCount?: number;
  nodes?: { author: Login | null }[];
};

export type NativeReview = {
  author: Login | null;
  state: string;
  submittedAt: string | null;
};

export type NativePull = {
  number: number;
  author?: Login | null;
  commits?: { totalCount?: number; nodes?: { commit: { oid: string } }[] };
  comments?: NativeDiscussion;
  reviews?: NativeDiscussion;
  latestOpinionatedReviews?: { nodes: NativeReview[] };
  closingIssuesReferences: {
    nodes: { number: number; repository: { nameWithOwner: string } }[];
  };
  latestReviews: {
    nodes: {
      author: { login: string; __typename: string } | null;
      state: string;
      submittedAt: string | null;
      commit: { oid: string } | null;
    }[];
  };
};

type Nodes<T> = { nodes?: (T | null)[] | null };

type ActivitySample = {
  commits?: Nodes<{
    commit?: { oid?: string; message?: string } | null;
  }> | null;
  comments?: Nodes<{ author: Login | null }> | null;
  reviews?: Nodes<{ author: Login | null }> | null;
};

function presentNodes<T>(connection: Nodes<T> | null | undefined) {
  return (connection?.nodes ?? []).filter((node): node is T => node != null);
}

export async function nativePullLinks(
  region: Region,
  token: string,
  pulls: Pull[],
) {
  const [owner, name] = region.slug.split('/');
  const candidates = pulls
    .filter(
      ({ number, state, merged_at }) =>
        Number.isSafeInteger(number) &&
        number > 0 &&
        (state === 'open' || merged_at),
    )
    .sort((left, right) => {
      const priority = (pull: Pull) =>
        Number(pull.state === 'open') * 2 +
        Number(linkedPullIssues(pull, region).length > 0);
      return priority(right) - priority(left);
    })
    .slice(0, 12);
  const samples = candidates
    .map(
      ({ number }) =>
        `sample${number}: pullRequest(number: ${number}) { ...ActivitySample }`,
    )
    .join(' ');
  const query = `
    query($owner: String!, $name: String!) {
      ${graphqlCostField}
      repository(owner: $owner, name: $name) {
        pullRequests(first: 50, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes { ...PullActivity }
        }
        merged: pullRequests(first: 50, states: MERGED, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes { ...PullActivity }
        }
        ${samples}
        issues(first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes {
            number
            timelineItems(last: 1, itemTypes: [REOPENED_EVENT, CLOSED_EVENT]) { nodes { __typename } }
          }
        }
      }
    }
    fragment PullActivity on PullRequest {
      number
      author { login }
      commits { totalCount }
      comments { totalCount }
      reviews(states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]) { totalCount }
      latestOpinionatedReviews(last: 10) { nodes { state submittedAt } }
      closingIssuesReferences(first: 20) { nodes { number repository { nameWithOwner } } }
      latestReviews(first: 10) { nodes { author { login __typename } state submittedAt commit { oid } } }
    }
    ${
      samples
        ? `fragment ActivitySample on PullRequest {
      commits(first: 35) { nodes { commit { oid message } } }
      comments(last: 25) { nodes { author { login } } }
      reviews(last: 25, states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]) { nodes { author { login __typename } } }
    }`
        : ''
    }`;
  const result = await githubGraphqlResult<{
    repository?:
      | (Partial<Record<`sample${number}`, ActivitySample | null>> & {
          pullRequests?: Nodes<NativePull> | null;
          merged?: Nodes<NativePull> | null;
          issues?: Nodes<{
            number: number;
            timelineItems?: Nodes<{ __typename: string }> | null;
          }> | null;
        })
      | null;
  }>(query, { owner, name }, token, 'pull-activity');
  // Only this operation uses independent fields from a partial response.
  const { repository } = result.data?.repository
    ? result.data
    : requireGraphqlData(result);
  if (!repository) throw new GitHubError(404);
  const activityByNumber = new Map(
    [
      ...presentNodes(repository.pullRequests),
      ...presentNodes(repository.merged),
    ].map((pull) => [pull.number, pull] as const),
  );
  const sampled = new Set(candidates.map(({ number }) => number));
  const links = new Map<number, PullLinks>();
  for (const { number, state, merged_at, head } of pulls) {
    const pull = activityByNumber.get(number);
    const sample = sampled.has(number)
      ? repository[`sample${number}`]
      : undefined;
    if (!pull && !sample) continue;
    const issues = presentNodes(pull?.closingIssuesReferences)
      .filter(
        (issue) =>
          issue.repository?.nameWithOwner?.toLowerCase() === region.slug,
      )
      .map(({ number }) => number);
    const submitted = presentNodes(pull?.latestReviews).filter(
      (entry) => entry.submittedAt,
    );
    const latest = submitted
      .filter(
        (review) =>
          review.state !== 'DISMISSED' && review.commit?.oid === head.sha,
      )
      .sort((a, b) =>
        (b.submittedAt ?? '').localeCompare(a.submittedAt ?? ''),
      )[0];
    const reviewer = pullActor(
      latest?.author?.login,
      latest?.author?.__typename,
    );
    const commits = presentNodes(sample?.commits);
    const commenters = presentNodes(sample?.comments);
    // The sample query filters out unsubmitted review states.
    const reviewers = presentNodes(sample?.reviews);
    const opinions = presentNodes(pull?.latestOpinionatedReviews);
    const counts = {
      commits: pull?.commits?.totalCount,
      comments: pull?.comments?.totalCount,
      reviews: pull?.reviews?.totalCount,
    };
    const activity: PullActivity = {
      shas: commits.flatMap(({ commit }) => (commit?.oid ? [commit.oid] : [])),
      ...counts,
      people: [
        pull?.author?.login,
        ...[...commenters, ...reviewers].map(({ author }) => author?.login),
      ].filter((login): login is string => Boolean(login)),
      complete:
        counts.comments === commenters.length &&
        counts.reviews === reviewers.length,
      opinion: latestOpinion(
        opinions.flatMap(({ state, submittedAt }) => {
          const opinion = reviewOpinion(state, submittedAt);
          return opinion ? [opinion] : [];
        }),
      ),
    };
    links.set(number, {
      issues,
      activity,
      activities: counts,
      commitCoauthors:
        state === 'open' || merged_at
          ? commitCoauthors(commits.map(({ commit }) => commit?.message))
          : undefined,
      reviewer,
      review: reviewer ? latest?.state : undefined,
      reviewParticipants: [
        ...new Set(
          [...reviewers, ...submitted].flatMap(({ author }) => {
            const agent = pullActor(author?.login, author?.__typename);
            return agent ? [agent] : [];
          }),
        ),
      ],
    });
  }
  const reopened = new Set(
    presentNodes(repository.issues)
      .filter(
        ({ timelineItems }) =>
          timelineItems?.nodes?.[0]?.__typename === 'ReopenedEvent',
      )
      .map(({ number }) => number),
  );
  return { links, reopened, partial: Boolean(result.errors?.length) };
}
