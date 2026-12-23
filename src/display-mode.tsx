import {
  createContext,
  useContext,
  useEffect,
  useId,
  useState,
  type ReactNode,
} from 'react';
import { Map as MapIcon, Workflow } from 'lucide-react';
import { currentWorld, replaceWorld } from './world-url.ts';
import type { DisplayMode } from './world-url.ts';
const ModeContext = createContext<{
  mode: DisplayMode;
  select: (value: DisplayMode) => void;
}>({
  mode: 'world',
  select: () => {},
});
const modes = {
  world: { name: '월드 모드', Icon: MapIcon },
  simple: { name: '간단 모드', Icon: Workflow },
} as const;

export function useDisplayMode() {
  return useContext(ModeContext).mode;
}

export function DisplayModeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState(() => currentWorld().mode);

  useEffect(() => {
    function restoreMode() {
      setMode(currentWorld().mode);
    }
    window.addEventListener('popstate', restoreMode);
    return () => window.removeEventListener('popstate', restoreMode);
  }, []);

  function select(value: DisplayMode) {
    replaceWorld({ ...currentWorld(), mode: value });
    setMode(value);
  }

  return (
    <ModeContext.Provider value={{ mode, select }}>
      <div data-display-mode={mode}>{children}</div>
    </ModeContext.Provider>
  );
}

/** 현재 모드의 글리프 하나를 보여 주고, 누르면 반대 모드로 전환합니다. */
export function ModeSwitch() {
  const { mode, select } = useContext(ModeContext);
  const descriptionId = useId();
  const isSimple = mode === 'simple';
  const target = isSimple ? 'world' : 'simple';
  const action = `${modes[target].name}로 전환`;
  const { Icon } = modes[mode];

  return (
    <button
      className="connect mode-switch"
      type="button"
      aria-label="간단 모드"
      aria-pressed={isSimple}
      aria-describedby={descriptionId}
      data-mode={mode}
      title={action}
      onClick={() => select(target)}
    >
      <span id={descriptionId} hidden>
        현재: {modes[mode].name} · {action}
      </span>
      <Icon size={19} aria-hidden="true" />
    </button>
  );
}
