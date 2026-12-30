import { useId } from 'react';
import { useDisplayMode } from './display-mode.tsx';
import { heritageSize } from './object-sizes.ts';
import {
  simpleFacility,
  simpleHeritage,
  simpleSprites,
  themedSimplePalace,
  themedSimplePalaceCrack,
  themedSimplePalaceLock,
} from './simple-art.ts';
import adventurerClaude from '../assets/characters/adventurer-claude.svg';
import adventurerCodex from '../assets/characters/adventurer-codex.svg';
import adventurerGemini from '../assets/characters/adventurer-gemini.svg';
import adventurerGrok from '../assets/characters/adventurer-grok.svg';
import monsterBoss from '../assets/characters/monster-boss.svg';
import monster from '../assets/characters/monster.svg';
import partyLeader from '../assets/characters/party-leader.svg';
import architectureWorkshop from '../assets/facilities/architecture-workshop.svg';
import controlTower from '../assets/facilities/control-tower.svg';
import demolitionSite from '../assets/facilities/demolition-site.svg';
import forge from '../assets/facilities/forge.svg';
import garden from '../assets/facilities/garden.svg';
import guardTower from '../assets/facilities/guard-tower.svg';
import library from '../assets/facilities/library.svg';
import machineWorkshop from '../assets/facilities/machine-workshop.svg';
import observatory from '../assets/facilities/observatory.svg';
import portal from '../assets/facilities/portal.svg';
import supplyDepot from '../assets/facilities/supply-depot.svg';
import trainingGround from '../assets/facilities/training-ground.svg';
import wallRepair from '../assets/facilities/wall-repair.svg';
import legacyArchive from '../assets/kingdom/legacy-archive.svg';
import legacyHallOfHeroes from '../assets/kingdom/legacy-hall-of-heroes.svg';
import legacyMonument from '../assets/kingdom/legacy-monument.svg';
import legacySageLibrary from '../assets/kingdom/legacy-sage-library.svg';
import plaza from '../assets/kingdom/plaza.svg';
import moatBridge from '../assets/kingdom/moat-bridge.svg';
import plazaCargo1 from '../assets/kingdom/plaza-cargo-1.svg';
import plazaCargo2 from '../assets/kingdom/plaza-cargo-2.svg';
import plazaCargo3 from '../assets/kingdom/plaza-cargo-3.svg';
import palace from '../assets/kingdom/palace.svg';
import palaceCrack from '../assets/kingdom/palace-crack.svg';
import palaceLock from '../assets/kingdom/palace-lock.svg';
import legacyArchiveSource from '../assets/kingdom/legacy-archive.svg?raw';
import legacyHallOfHeroesSource from '../assets/kingdom/legacy-hall-of-heroes.svg?raw';
import legacyMonumentSource from '../assets/kingdom/legacy-monument.svg?raw';
import legacySageLibrarySource from '../assets/kingdom/legacy-sage-library.svg?raw';
import palaceSource from '../assets/kingdom/palace.svg?raw';

const images = {
  adventurerClaude,
  adventurerCodex,
  adventurerGemini,
  adventurerGrok,
  monsterBoss,
  monster,
  partyLeader,
  architectureWorkshop,
  controlTower,
  demolitionSite,
  forge,
  garden,
  guardTower,
  library,
  machineWorkshop,
  observatory,
  portal,
  supplyDepot,
  trainingGround,
  wallRepair,
  legacyArchive,
  legacyHallOfHeroes,
  legacyMonument,
  legacySageLibrary,
  palace,
  palaceCrack,
  palaceLock,
  plaza,
  plazaCargo1,
  plazaCargo2,
  plazaCargo3,
  moatBridge,
} as const;

export type WorldSprite = keyof typeof images;

const diagramImages: Partial<Record<WorldSprite, string>> = {
  ...simpleSprites,
  legacyArchive: simpleHeritage[2].src,
  legacyHallOfHeroes: simpleHeritage[2].src,
  legacySageLibrary: simpleHeritage[2].src,
  legacyMonument: simpleHeritage[2].src,
};

// Kingdom-themed art is inlined so its classes can read the kingdom's
// palette variables; every other sprite stays an image.
const inlineSources: Partial<Record<WorldSprite, string>> = {
  palace: palaceSource,
  legacyArchive: legacyArchiveSource,
  legacyHallOfHeroes: legacyHallOfHeroesSource,
  legacyMonument: legacyMonumentSource,
  legacySageLibrary: legacySageLibrarySource,
};

const instanceToken = '__world_art__';

function inlineTemplate(source: string) {
  const [, attributes, body] = source.match(/<svg([^>]*)>([\s\S]*)<\/svg>/)!;
  const viewBox = attributes.match(/viewBox="([^"]+)"/)![1];
  const content = body
    // The decorative art keeps the image's empty accessible name and has
    // no tooltip of its own.
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    // Inline style sheets apply to the whole document, so each rule is
    // limited to its own instance.
    .replace(/<style>([\s\S]*?)<\/style>/g, (_, css: string) => {
      const scoped = css.replace(
        /([^{}]+)\{/g,
        (_rule, selectors: string) =>
          `${selectors
            .split(',')
            .map((selector) => `#${instanceToken} ${selector.trim()}`)
            .join(', ')} {`,
      );
      return `<style>${scoped}</style>`;
    })
    // References stay within the instance when several copies are shown.
    .replace(/\bid="([^"]+)"/g, `id="${instanceToken}-$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${instanceToken}-$1)`);
  return { viewBox, content };
}

const inlineTemplates = Object.fromEntries(
  Object.entries(inlineSources).map(([sprite, source]) => [
    sprite,
    inlineTemplate(source),
  ]),
) as Partial<Record<WorldSprite, ReturnType<typeof inlineTemplate>>>;

function InlineArt({
  sprite,
  template,
  size,
  className,
}: {
  sprite: WorldSprite;
  template: ReturnType<typeof inlineTemplate>;
  size: number;
  className?: string;
}) {
  const id = `world-art-${useId().replace(/[^\w-]/g, '')}`;
  return (
    <svg
      id={id}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={template.viewBox}
      data-sprite={sprite}
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{
        __html: template.content.replaceAll(instanceToken, id),
      }}
    />
  );
}

export function spriteUrl(sprite: WorldSprite, mode: 'simple' | 'world') {
  return mode === 'world'
    ? images[sprite]
    : (diagramImages[sprite] ?? simpleFacility);
}

export function WorldArt({
  sprite,
  size,
  heritageTier,
  className,
}: {
  sprite: WorldSprite;
  className?: string;
} & (
  | { size: number; heritageTier?: never }
  | { size?: never; heritageTier: number }
)) {
  const mode = useDisplayMode();
  const bar =
    mode === 'simple' && heritageTier !== undefined
      ? simpleHeritage[Math.max(1, heritageTier) - 1]
      : undefined;
  const spriteSize =
    heritageTier === undefined ? size : heritageSize(heritageTier);
  const template = mode === 'world' ? inlineTemplates[sprite] : undefined;
  if (template)
    return (
      <InlineArt
        sprite={sprite}
        template={template}
        size={spriteSize}
        className={className}
      />
    );
  const themedSrc =
    mode !== 'simple'
      ? undefined
      : sprite === 'palaceCrack'
        ? themedSimplePalaceCrack
        : sprite === 'palaceLock'
          ? themedSimplePalaceLock
          : inlineTemplates[sprite]
            ? sprite === 'palace'
              ? themedSimplePalace
              : (bar ?? simpleHeritage[2]).themedSrc
            : undefined;
  return (
    <img
      ref={(image) => {
        if (!image) return;
        if (!themedSrc) {
          image.removeAttribute('srcset');
          return;
        }
        // An SVG image cannot inherit document CSS. Resolve the same accent
        // used by inline world art without changing the fallback asset.
        const accent = getComputedStyle(image)
          .getPropertyValue('--kingdom-accent')
          .trim();
        if (!accent) {
          image.removeAttribute('srcset');
          return;
        }
        const source = themedSrc(accent);
        if (image.srcset !== source) image.srcset = source;
      }}
      src={bar?.src ?? spriteUrl(sprite, mode)}
      data-sprite={sprite}
      width={bar?.width ?? spriteSize}
      height={bar?.height ?? spriteSize}
      className={className}
      alt=""
      draggable={false}
    />
  );
}
