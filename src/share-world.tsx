import { useEffect, useState } from 'react';
import { Check, Link, X } from 'lucide-react';
import { currentWorld, sharedWorldUrl } from './world-url.ts';

type CopyResult = 'copied' | 'failed';

const label = '월드 주소 복사';
const messages: Record<CopyResult, string> = {
  copied: '월드 주소를 복사했습니다.',
  failed: '월드 주소를 복사하지 못했습니다.',
};
const icons = { copied: Check, failed: X };
const feedbackDuration = 2000;

/** 왕국 목록·순서·표시 모드만 담은 현재 월드 주소를 복사합니다. */
export function ShareWorldButton() {
  const [result, setResult] = useState<{ kind: CopyResult }>();

  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(
      () => setResult(undefined),
      feedbackDuration,
    );
    return () => window.clearTimeout(timer);
  }, [result]);

  async function copy() {
    const url = sharedWorldUrl(new URL(location.href), currentWorld());
    try {
      // 보안 컨텍스트가 아니면 Clipboard API가 없어 여기서 실패로 처리합니다.
      await navigator.clipboard.writeText(url.href);
      setResult({ kind: 'copied' });
    } catch {
      setResult({ kind: 'failed' });
    }
  }

  const Icon = result ? icons[result.kind] : Link;
  const message = result ? messages[result.kind] : '';

  return (
    <button
      type="button"
      className="connect share-world-button"
      data-result={result?.kind}
      aria-label={label}
      title={message || label}
      onClick={copy}
    >
      <Icon size={19} aria-hidden="true" />
      <span className="sr-only" role="status">
        {message}
      </span>
    </button>
  );
}
