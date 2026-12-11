import type { ReactNode } from 'react';
import { objectSizes, monsterSize } from './object-sizes.ts';
import { WorldArt, type WorldSprite } from './world-art.tsx';
import { Hammer, ScrollText, Swords, X } from 'lucide-react';
import type { Adventurer, AdventurerRole, Agent } from '../server/model.ts';

export const agentNames: Record<Agent, string> = {
  codex: 'Codex',
  claude: 'Claude',
};

// Grok and Gemini have art and a legend entry only; observed work is still
// attributed to the agents in `Agent`.
export type Character = Agent | 'grok' | 'gemini';

export const characterNames: Record<Character, string> = {
  ...agentNames,
  grok: 'Grok',
  gemini: 'Gemini',
};

const adventurerSprites: Record<Character, WorldSprite> = {
  codex: 'adventurerCodex',
  claude: 'adventurerClaude',
  grok: 'adventurerGrok',
  gemini: 'adventurerGemini',
};

const roleNames: Record<AdventurerRole, string> = {
  develop: '개발',
  review: '리뷰',
};

export function MonsterGlyph({
  boss = false,
  defeated = false,
  reopened = false,
  commits = 0,
}) {
  const size = monsterSize(boss, commits);
  return (
    <span
      className={`monster-glyph${boss ? ' boss' : ''}${defeated ? ' defeated' : ''}${reopened ? ' revived' : ''}`}
      aria-hidden="true"
    >
      <WorldArt sprite={boss ? 'monsterBoss' : 'monster'} size={size} />
      {defeated && <X className="monster-remains" size={11} />}
      {reopened && <span className="monster-revival" />}
    </span>
  );
}

type PartyGlyphProps = { className?: string };

export function PartyLeaderGlyph({ className }: PartyGlyphProps) {
  return (
    <WorldArt
      sprite="partyLeader"
      size={objectSizes.officer}
      className={className}
    />
  );
}

export function AdventurerGlyph({
  agent,
  active,
  fallen,
  forge = false,
}: {
  agent: Character;
  active?: AdventurerRole;
  fallen?: boolean;
  forge?: boolean;
}) {
  const RoleIcon =
    active === 'develop' ? (forge ? Hammer : Swords) : ScrollText;
  return (
    <span
      className={`adventurer-glyph ${agent}${active ? ` active ${active}` : ''}${fallen ? ' fallen' : ''}${forge ? ' crafting' : ''}`}
      aria-hidden="true"
    >
      <WorldArt
        sprite={adventurerSprites[agent]}
        size={objectSizes.adventurer}
        className="adventurer-avatar"
      />
      {active && <RoleIcon className="adventurer-role" size={10} />}
    </span>
  );
}

export function partyLabel(member: Adventurer, resting: string) {
  const task = member.fallen
    ? '쓰러짐'
    : member.active
      ? `${roleNames[member.active]} 중`
      : resting;
  return `${agentNames[member.agent]} · ${task}`;
}

export function partyLeaderLabel(state: 'active' | 'resting') {
  return `GitHub · ${state === 'active' ? 'CI' : '대기'}`;
}

export function AdventurerParty({
  members,
  resting,
  detailed = false,
  leader,
  forge = false,
  showTitles = true,
  badge,
}: {
  members: Adventurer[];
  resting: string;
  detailed?: boolean;
  leader?: 'active' | 'resting';
  forge?: boolean;
  showTitles?: boolean;
  badge?: ReactNode;
}) {
  if (!leader && !members.length) return null;
  const ordered = members.toSorted(
    (left, right) =>
      Number(right.roles.includes('develop')) -
      Number(left.roles.includes('develop')),
  );
  const responsible = ordered.find((member) => member.active || member.fallen);
  const badgeMember = responsible ?? (leader ? undefined : ordered.at(-1));
  return (
    <span className={`adventurer-party${detailed ? ' detailed' : ''}`}>
      {leader && (
        <span
          className="adventurer"
          title={showTitles ? partyLeaderLabel(leader) : undefined}
        >
          <PartyLeaderGlyph
            className={
              leader === 'active'
                ? 'working-party-leader'
                : 'resting-party-leader'
            }
          />
          {!badgeMember && badge}
          {detailed && <strong>{partyLeaderLabel(leader)}</strong>}
        </span>
      )}
      {ordered.map((member) => (
        <span
          className="adventurer"
          key={member.agent}
          title={showTitles ? partyLabel(member, resting) : undefined}
        >
          <AdventurerGlyph
            agent={member.agent}
            active={member.fallen ? undefined : member.active}
            fallen={member.fallen}
            forge={forge}
          />
          {member === badgeMember && badge}
          {detailed && (
            <span>
              <strong>{partyLabel(member, resting)}</strong>
              <small>
                참여 역할{' '}
                {member.roles.map((role) => roleNames[role]).join(' · ')}
              </small>
            </span>
          )}
        </span>
      ))}
    </span>
  );
}
