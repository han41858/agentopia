import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { objectSizes, monsterSize } from './object-sizes.ts';
import { WorldArt, type WorldSprite } from './world-art.tsx';
import { Hammer, ScrollText, ShieldCheck, Swords, X } from 'lucide-react';
import { partyMemberLabel } from './party-display.ts';
import type { DisplayMember, LegendRole } from './party-display.ts';

const roleArt: Record<
  Exclude<LegendRole, 'leader'>,
  { sprite: WorldSprite; palette: string }
> = {
  planner: { sprite: 'adventurerGemini', palette: 'gemini' },
  developer: { sprite: 'adventurerCodex', palette: 'codex' },
  reviewer: { sprite: 'adventurerClaude', palette: 'claude' },
  validator: { sprite: 'adventurerGrok', palette: 'grok' },
};

const providerNames = {
  github: 'GitHub Actions',
  codex: 'Codex',
  claude: 'Claude',
};

function MonsterRevival() {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const ring = ref.current;
    const glyph = ring?.parentElement;
    if (
      !ring ||
      !glyph ||
      document.visibilityState !== 'visible' ||
      typeof IntersectionObserver === 'undefined'
    )
      return;

    let timeout: number | undefined;
    // Observe the glyph itself: a kingdom can be visible while its monsters
    // are clipped. An offscreen result consumes the effect rather than pausing it.
    const observer = new IntersectionObserver((entries) => {
      if (
        document.visibilityState !== 'visible' ||
        entries.some(({ isIntersecting }) => !isIntersecting)
      ) {
        stop();
      } else if (entries.length && ring.hidden) {
        ring.hidden = false;
        timeout = window.setTimeout(stop, 900);
      }
    });
    const stop = () => {
      ring.hidden = true;
      window.clearTimeout(timeout);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
    function onVisibility() {
      if (document.visibilityState !== 'visible') stop();
    }

    document.addEventListener('visibilitychange', onVisibility);
    observer.observe(glyph);
    return stop;
  }, []);

  return <span ref={ref} className="monster-revival" hidden />;
}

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
      {reopened && !defeated && <MonsterRevival />}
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

export function PartyRoleGlyph({
  role,
  active,
  fallen,
  forge = false,
}: {
  role: LegendRole;
  active?: boolean;
  fallen?: boolean;
  forge?: boolean;
}) {
  if (role === 'leader')
    return (
      <PartyLeaderGlyph
        className={active ? 'working-party-leader' : 'resting-party-leader'}
      />
    );

  const { sprite, palette } = roleArt[role];
  // Verification reuses the existing inspection poses and pose clock.
  const pose = role === 'developer' ? 'develop' : 'review';
  const RoleIcon =
    role === 'developer'
      ? forge
        ? Hammer
        : Swords
      : role === 'validator'
        ? ShieldCheck
        : ScrollText;
  return (
    <span
      className={`adventurer-glyph ${palette}${active ? ` active ${pose}` : ''}${fallen ? ' fallen' : ''}${forge ? ' crafting' : ''}`}
      aria-hidden="true"
    >
      <WorldArt
        sprite={sprite}
        size={objectSizes.adventurer}
        className="adventurer-avatar"
      />
      {active && <RoleIcon className="adventurer-role" size={10} />}
    </span>
  );
}

export function AdventurerParty({
  members,
  forge = false,
}: {
  members: DisplayMember[];
  forge?: boolean;
}) {
  if (!members.length) return null;
  const leadCount = members.length % 2;
  const rows = leadCount ? [members.slice(0, leadCount)] : [];
  for (let index = leadCount; index < members.length; index += 2)
    rows.push(members.slice(index, index + 2));

  return (
    <span className="adventurer-party" aria-hidden="true">
      {rows.map((row, index) => (
        <span className="adventurer-party-row" key={index}>
          {row.map(({ role, active, fallen }) => (
            <span
              className="adventurer"
              key={role}
              data-party-role={role}
              data-active={active}
            >
              <PartyRoleGlyph
                role={role}
                active={active}
                fallen={fallen}
                forge={forge}
              />
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}

export function PartyDetails({ members }: { members: DisplayMember[] }) {
  if (!members.length) return null;
  return (
    <section aria-label="파티">
      <h4>파티</h4>
      <ul>
        {members.map((member) => {
          const sources = [
            ...member.providers.map(({ service, models }) =>
              [providerNames[service], ...(models ?? [])].join(' · '),
            ),
            ...(member.models ?? []),
          ];
          return (
            <li key={member.role}>
              {partyMemberLabel(member)}
              {sources.length > 0 && <small> — {sources.join(' / ')}</small>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
