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
const options = [
  { value: 'world', Icon: MapIcon },
  { value: 'simple', Icon: Workflow },
] as const;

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

export function ModeSwitch() {
  const { mode, select } = useContext(ModeContext);
  const descriptionId = useId();
  const isSimple = mode === 'simple';
  const currentMode = isSimple ? '현재: 간단 모드' : '현재: 월드 모드';

  return (
    <button
      className="mode-switch"
      type="button"
      aria-label="간단 모드"
      aria-pressed={isSimple}
      aria-describedby={descriptionId}
      title={currentMode}
      onClick={() => select(isSimple ? 'world' : 'simple')}
    >
      <span id={descriptionId} hidden>
        {currentMode}
      </span>
      {options.map(({ value, Icon }) => (
        <span
          key={value}
          className="mode-switch-option"
          data-active={mode === value}
        >
          <Icon size={17} aria-hidden="true" />
        </span>
      ))}
    </button>
  );
}
