export type FacilityKind =
  | 'workshop'
  | 'forge'
  | 'wall'
  | 'garden'
  | 'library'
  | 'training'
  | 'machine'
  | 'repair'
  | 'guard'
  | 'control'
  | 'supply'
  | 'observatory'
  | 'portal'
  | 'demolition';

const kindsByMoji: Readonly<Record<string, FacilityKind>> = {
  '✨': 'forge',
  '🐛': 'wall',
  '💄': 'garden',
  '🎨': 'garden',
  '💬': 'garden',
  '📝': 'library',
  '✅': 'training',
  '🧪': 'training',
  '⚡': 'machine',
  '♻': 'repair',
  '🔀': 'repair',
  '🧹': 'repair',
  '🗂': 'repair',
  '🔒': 'guard',
  '🔐': 'guard',
  '👷': 'control',
  '💚': 'control',
  '🤖': 'control',
  '🚦': 'control',
  '🔧': 'supply',
  '📦': 'supply',
  '⬆': 'supply',
  '⬇': 'supply',
  '🏷': 'supply',
  '🍱': 'supply',
  '🗃': 'supply',
  '📈': 'observatory',
  '🔊': 'observatory',
  '📊': 'observatory',
  '🚀': 'portal',
  '🔖': 'portal',
  '🔥': 'demolition',
};

export function facilityKind(title: string): FacilityKind {
  const [first] = title.trimStart();
  return kindsByMoji[first] ?? 'workshop';
}

export function isCurrentFacility(pull: {
  merged?: boolean;
  cancelled?: boolean;
}) {
  return !pull.merged && !pull.cancelled;
}
