import { useEffect, useState } from 'react';
import {
  announcedVersion,
  dismissedVersionKey,
  servedVersion,
  versionCheckDue,
  versionCheckInterval,
  versionCheckTimeout,
  versionPath,
} from './app-version.ts';
import './app-update.css';

// vite.config.ts가 빌드마다 정하는 실행 중인 빌드의 식별자입니다.
declare const __APP_VERSION__: string;

function readDismissed() {
  try {
    return localStorage.getItem(dismissedVersionKey) ?? undefined;
  } catch {
    return undefined;
  }
}

/** 배포된 버전을 조회합니다. 조회하지 못하면 안내 없이 넘어갑니다. */
async function fetchVersion(signal: AbortSignal) {
  try {
    const response = await fetch(versionPath, { cache: 'no-store', signal });
    if (!response.ok) return undefined;
    return servedVersion(await response.json());
  } catch {
    return undefined;
  }
}

function useServedVersion() {
  const [served, setServed] = useState<string>();
  useEffect(() => {
    let disposed = false;
    let request: AbortController | undefined;
    let last: number | undefined;

    async function check() {
      if (request) return;
      const current = new AbortController();
      request = current;
      last = Date.now();
      // 응답이 끝나지 않으면 조회를 버려 다음 확인이 이어지게 합니다.
      const timeout = window.setTimeout(
        () => current.abort(),
        versionCheckTimeout,
      );
      const version = await fetchVersion(current.signal);
      window.clearTimeout(timeout);
      request = undefined;
      // 조회 실패와 버린 조회는 직전 결과를 바꾸지 않습니다.
      if (version && !disposed && !current.signal.aborted) setServed(version);
    }
    function checkActive() {
      if (
        document.visibilityState === 'visible' &&
        versionCheckDue(last, Date.now())
      )
        void check();
    }
    function checkRestored(event: PageTransitionEvent) {
      if (event.persisted) checkActive();
    }

    void check();
    const timer = window.setInterval(() => {
      // 숨겨진 동안에는 조회하지 않고, 다시 보일 때 확인합니다.
      if (document.visibilityState === 'visible') void check();
    }, versionCheckInterval);
    document.addEventListener('visibilitychange', checkActive);
    window.addEventListener('focus', checkActive);
    window.addEventListener('pageshow', checkRestored);
    return () => {
      disposed = true;
      request?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkActive);
      window.removeEventListener('focus', checkActive);
      window.removeEventListener('pageshow', checkRestored);
    };
  }, []);
  return served;
}

/**
 * 새 배포를 알리고, 사용자가 선택할 때만 현재 주소 그대로 다시 불러옵니다.
 * 주소의 왕국 구성과 로컬 스토리지의 토큰·저장소 이력은 다시 불러와도 남습니다.
 */
export function AppUpdate() {
  const served = useServedVersion();
  const [dismissed, setDismissed] = useState(readDismissed);
  const version = announcedVersion({
    running: __APP_VERSION__,
    served,
    dismissed,
  });
  if (!version) return null;

  function update() {
    // 팝업은 모달이라 열려 있는 동안 이 안내를 조작할 수 없습니다. 다른 경로로
    // 호출되더라도 팝업의 저장하지 않은 변경을 버리지 않습니다.
    if (document.querySelector('dialog[open]')) return;
    location.reload();
  }

  function later(version: string) {
    setDismissed(version);
    try {
      localStorage.setItem(dismissedVersionKey, version);
    } catch {
      // 저장할 수 없으면 이 탭에서만 기억합니다.
    }
  }

  return (
    <aside className="app-update" role="status" aria-label="앱 업데이트">
      <p>새 버전을 사용할 수 있습니다.</p>
      <div className="app-update-actions">
        <button type="button" className="app-update-apply" onClick={update}>
          업데이트
        </button>
        <button type="button" onClick={() => later(version)}>
          나중에
        </button>
      </div>
    </aside>
  );
}
