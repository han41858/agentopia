// Every symbol uses the RPG sprite's aspect ratio and its existing display box.
function symbol(body: string, viewBox = '0 0 48 48') {
  return (
    'data:image/svg+xml,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="#294455" stroke="#9cbbc9" stroke-width="1.7">${body}</svg>`,
    )
  );
}

function badge(letters: string, fill: string) {
  return symbol(
    `<circle cx="24" cy="24" r="20" fill="${fill}"/><text x="24" y="30" text-anchor="middle" font-family="system-ui,sans-serif" font-size="17" font-weight="700" fill="white" stroke="none">${letters}</text>`,
  );
}

function kingdomSymbol(body: string, viewBox: string, accent: string) {
  return symbol(
    `<style>
      rect:not([fill="none"]) { fill: color-mix(in oklch, #294455 40%, ${accent}); }
      svg { stroke: color-mix(in oklch, #9cbbc9 55%, ${accent}); }
    </style>${body}`,
    viewBox,
  );
}

const palaceBody =
  '<rect x="7" y="7" width="34" height="34" rx="3"/><rect x="12" y="12" width="24" height="24" rx="1" fill="none"/>';
const palaceViewBox = '0 0 48 48';
const simpleHub = symbol(palaceBody, palaceViewBox);

export function themedSimplePalace(accent: string) {
  return kingdomSymbol(palaceBody, palaceViewBox, accent);
}
// A crack laid over the palace symbol. It is drawn in the symbol's own line
// color and thins toward the tips.
const palaceCrackLines: [points: string, width: number][] = [
  ['30.5,7 31,12 28.6,14.2 29,20 26.2,22.4 26.4,26.5', 3.8],
  ['26.4,26.5 24.4,28.4 24.6,31.5', 2.66],
  ['24.6,31.5 23.4,33.6', 1.71],
  ['29,20 32.6,21.6 33,24.6', 2.66],
  ['33,24.6 34.8,26', 1.71],
  ['28.6,14.2 24.6,15 23.8,17.6', 2.66],
  ['23.8,17.6 21,18.4 20.4,20.6', 1.71],
  ['26.2,22.4 22.6,23 21.8,25.2', 1.9],
  ['7,31.5 11.6,32.2 13,30.4 17,30.8', 3.23],
  ['17,30.8 18.6,32.6 21,32.4', 2.09],
  ['13,30.4 13.4,27.4', 1.9],
  ['11.6,32.2 12.4,35.6 11.6,37.6', 1.9],
];
const palaceCrackBody =
  '<g fill="none" stroke-linecap="round">' +
  palaceCrackLines
    .map(
      ([points, width]) =>
        `<polyline points="${points}" stroke-width="${width}"/>`,
    )
    .join('') +
  '</g>';

export function themedSimplePalaceCrack(accent: string) {
  return kingdomSymbol(palaceCrackBody, palaceViewBox, accent);
}
// A closed lock in the palace symbol's lower right corner, clear of the crack.
const palaceLockBody =
  '<path d="M28.8 30v-1.6a2.2 2.2 0 0 1 4.4 0V30" fill="none"/><rect x="27" y="30" width="8" height="5.4" rx="1"/>';

export function themedSimplePalaceLock(accent: string) {
  return kingdomSymbol(palaceLockBody, palaceViewBox, accent);
}
export const simpleFacility = symbol(
  '<rect x="6" y="6" width="36" height="36" rx="3"/>',
);
export const simpleSprites = {
  palace: simpleHub,
  palaceCrack: symbol(palaceCrackBody, palaceViewBox),
  palaceLock: symbol(palaceLockBody, palaceViewBox),
  plaza: symbol(
    '<rect x="28" y="16" width="40" height="40" rx="3"/>',
    '0 0 96 72',
  ),
  moatBridge: symbol('<path d="M48 0v28" fill="none"/>', '0 0 96 28'),
  // Cargo keeps each stage's sprite box and stacks one square per crate.
  plazaCargo1: symbol(
    '<rect x="5.5" y="25" width="9" height="9" rx="1.5"/>',
    '0 0 20 36',
  ),
  plazaCargo2: symbol(
    '<rect x="3.5" y="25" width="9" height="9" rx="1.5"/><rect x="15.5" y="25" width="9" height="9" rx="1.5"/><rect x="9.5" y="14" width="9" height="9" rx="1.5"/>',
    '0 0 28 36',
  ),
  plazaCargo3: symbol(
    '<rect x="1.5" y="25" width="9" height="9" rx="1.5"/><rect x="13.5" y="25" width="9" height="9" rx="1.5"/><rect x="25.5" y="25" width="9" height="9" rx="1.5"/><rect x="7.5" y="14" width="9" height="9" rx="1.5"/><rect x="19.5" y="14" width="9" height="9" rx="1.5"/><rect x="13.5" y="3" width="9" height="9" rx="1.5"/>',
    '0 0 36 36',
  ),
  monster: symbol(
    '<circle cx="24" cy="24" r="18" fill="#384353" stroke="#c1b4c8"/>',
  ),
  monsterBoss: symbol(
    '<path d="M13 6h22l10 18-10 18H13L3 24z" fill="#473d51" stroke="#d0b9db"/>',
  ),
  adventurerCodex: badge('CX', '#27564e'),
  adventurerClaude: badge('CL', '#704934'),
  adventurerGrok: badge('GK', '#4a4f5c'),
  adventurerGemini: badge('GM', '#4f3f8f'),
  partyLeader: badge('A', '#3e5176'),
};
export const simpleHeritageHeights = [12, 26, 40, 54, 68] as const;

export const simpleHeritage = simpleHeritageHeights.map((height) => {
  const viewBox = `0 0 18 ${height}`;
  const body = `<g stroke-width="1.2"><rect x="4.8" y="1" width="8.4" height="${height - 3}" rx="0.7" fill="#6c97a0"/><path d="M0.6 ${height - 1}h16.8"/></g>`;
  return {
    width: 18,
    height,
    src: symbol(body, viewBox),
    themedSrc: (accent: string) => kingdomSymbol(body, viewBox, accent),
  };
});
