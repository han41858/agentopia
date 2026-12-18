import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { GripVertical, KeyRound, X } from 'lucide-react';
import { repositoryInput, repositoryOwner } from '../server/model.ts';
import type { Region, Repository, RepositoryPage } from '../server/model.ts';
import type { TokenStatus } from './token-status.ts';
import {
  forgetHistory,
  historyKey,
  readHistory,
} from './repository-history.ts';
import { useRepositoryOrder } from './repository-order.ts';
import { request } from './request.ts';
import { Dialog } from './dialog.tsx';
import { KingdomOrderPanel } from './kingdom-order-dialog.tsx';
import { kingdomTheme } from './map-markers.tsx';
import { WorldArt } from './world-art.tsx';

export function TokenDialog({
  token,
  status,
  setToken,
  openAdd,
  close,
}: {
  token: string;
  status: TokenStatus;
  setToken: (token: string) => void;
  openAdd: () => void;
  close: () => void;
}) {
  const [value, setValue] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = value.trim();
    if (!next) return;
    setToken(next);
    close();
    openAdd();
  }
  return (
    <Dialog title="GitHub 연결" close={close}>
      <p>
        비공개 지역을 탐험하거나 GitHub API 사용 한도를 높이려면 GitHub 토큰을
        연결하세요.
      </p>
      {token && (
        <div className="token-result" role="status">
          <strong className="token-status" data-tone={status.tone}>
            {status.label}
          </strong>
          <p>{status.description}</p>
        </div>
      )}
      <form className="token-form" onSubmit={submit}>
        <input
          id="github-token"
          aria-label="GitHub 토큰"
          type="password"
          autoComplete="off"
          required
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="github_pat_…"
        />
        <button type="submit" className="primary">
          <KeyRound size={16} /> {token ? '토큰 변경' : '토큰 연결'}
        </button>
      </form>
      {token && (
        <button
          className="text-button"
          onClick={() => {
            setToken('');
            close();
          }}
        >
          현재 토큰 연결 해제
        </button>
      )}
    </Dialog>
  );
}

type RepositoryPanelStatus = { dirty: boolean; busy: boolean };

type RepositoryPanelProps = {
  token: string;
  regions: Region[];
  save: (added: Repository[], removed: string[], order: string[]) => boolean;
  close: () => void;
};

export function RepositoryDialog({
  showOrder,
  setShowOrder,
  applyOrder,
  ...props
}: RepositoryPanelProps & {
  showOrder: boolean;
  setShowOrder: (show: boolean) => void;
  applyOrder: (slugs: string[]) => void;
}) {
  const id = useId();
  const tabs = useRef<HTMLDivElement>(null);
  const [status, setPanelStatus] = useState<RepositoryPanelStatus>({
    dirty: false,
    busy: false,
  });
  const canOrder = props.regions.length >= 2;
  const ordering = showOrder && canOrder;
  const activeTab = ordering ? 'order' : 'selection';

  function activate(order: boolean) {
    if (order === ordering || status.busy) return;
    if (
      status.dirty &&
      !window.confirm('저장하지 않은 변경을 폐기하시겠습니까?')
    )
      return;
    setShowOrder(order);
  }

  return (
    <Dialog
      title="저장소 관리"
      className={
        ordering
          ? 'repository-dialog repository-order-dialog'
          : 'repository-dialog'
      }
      layoutKey={activeTab}
      close={props.close}
    >
      <div
        className="repository-tabs"
        role="tablist"
        aria-label="저장소 관리"
        ref={tabs}
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
            return;
          const enabled = Array.from(
            tabs.current?.querySelectorAll<HTMLButtonElement>(
              'button:not(:disabled)',
            ) ?? [],
          );
          const index = enabled.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          if (index < 0) return;
          event.preventDefault();
          const target =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? enabled.length - 1
                : (index +
                    (event.key === 'ArrowLeft' ? -1 : 1) +
                    enabled.length) %
                  enabled.length;
          enabled[target]?.focus();
        }}
      >
        {(['selection', 'order'] as const).map((tab) => {
          const order = tab === 'order';
          const selected = tab === activeTab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`${id}-${tab}`}
              aria-controls={`${id}-${tab}-panel`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              disabled={(!canOrder && order) || (status.busy && !selected)}
              onClick={() => activate(order)}
            >
              {order ? '순서 조정' : '저장소 선택'}
            </button>
          );
        })}
      </div>
      {(['selection', 'order'] as const).map((tab) => (
        <div
          key={tab}
          className="repository-tab-panel"
          role="tabpanel"
          id={`${id}-${tab}-panel`}
          aria-labelledby={`${id}-${tab}`}
          hidden={tab !== activeTab}
        >
          {tab === activeTab &&
            (ordering ? (
              <KingdomOrderPanel
                regions={props.regions}
                apply={applyOrder}
                setPanelStatus={setPanelStatus}
              />
            ) : (
              <RepositoryPanel {...props} setPanelStatus={setPanelStatus} />
            ))}
        </div>
      ))}
    </Dialog>
  );
}

function RepositoryPanel({
  token,
  regions,
  save,
  close,
  setPanelStatus,
}: RepositoryPanelProps & {
  setPanelStatus: (status: RepositoryPanelStatus) => void;
}) {
  const [value, setValue] = useState('');
  const [page, setPage] = useState<RepositoryPage>();
  // Only checkboxes the user set against the map: true adds, false removes.
  const [changes, setChanges] = useState<Map<string, boolean>>(new Map());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const resultsRef = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController>(null);
  useEffect(() => {
    const results = resultsRef.current;
    if (!error || !results) return;

    // Show the start of the error without moving focus or scrolling the map.
    const body = results.closest<HTMLElement>('.dialog-body');
    if (body && getComputedStyle(body).overflowY === 'auto') {
      body.scrollTop +=
        results.getBoundingClientRect().top - body.getBoundingClientRect().top;
    } else {
      results.scrollTop = 0;
    }
  }, [error]);
  // Remembered repositories are listed from storage without a GitHub request.
  const [history, setHistory] = useState(readHistory);
  useEffect(() => {
    function restoreHistory(event: StorageEvent) {
      if (
        event.storageArea === localStorage &&
        (event.key === null || event.key === historyKey)
      )
        setHistory(readHistory());
    }
    window.addEventListener('storage', restoreHistory);
    return () => window.removeEventListener('storage', restoreHistory);
  }, []);
  // Private history is not shown without the authentication that read it.
  const remembered = new Map(
    history
      .filter((repo) => token || !repo.private)
      .map((repo) => [repo.slug, repo]),
  );
  const owner = repositoryOwner(value);
  const existing = new Set(regions.map(({ slug }) => slug));
  const additions = [...changes].filter(
    ([slug, selected]) => selected && !existing.has(slug),
  );
  const removals = [...changes].filter(
    ([slug, selected]) => !selected && existing.has(slug),
  );
  // History order comes first; the stored limit does not apply to this list.
  const recent = [
    ...new Set([
      ...remembered.keys(),
      ...existing,
      ...additions.map(([slug]) => slug),
    ]),
  ];
  const unused = new Set(
    [...remembered.keys()].filter(
      (slug) => !existing.has(slug) && changes.get(slug) !== true,
    ),
  );
  const [order, setOrder] = useState<{ regions: Region[]; slugs: string[] }>();
  const [expandedName, setExpandedName] = useState<string>();
  const baseline = [
    ...regions
      .map(({ slug }) => slug)
      .filter((slug) => changes.get(slug) !== false),
    ...additions.map(([slug]) => slug),
  ];
  const ordered =
    order?.regions === regions
      ? order.slugs.filter((slug) => baseline.includes(slug))
      : [];
  const editing = [
    ...ordered,
    ...baseline.filter((slug) => !ordered.includes(slug)),
  ];
  const reordered = editing.some((slug, index) => slug !== baseline[index]);
  const changed = reordered || additions.length + removals.length > 0;
  const sort = useRepositoryOrder(editing, regions, pending, (slugs) =>
    setOrder(
      slugs.some((slug, index) => slug !== baseline[index])
        ? { regions, slugs }
        : undefined,
    ),
  );
  const busy = pending || sort.active;
  useLayoutEffect(() => {
    setPanelStatus({ dirty: changed, busy });
  }, [changed, busy, setPanelStatus]);
  useLayoutEffect(() => () => controller.current?.abort(), []);

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (controller.current || sort.active) return;
    const current = new AbortController();
    controller.current = current;
    setError('');
    setPending(true);
    try {
      await operation(current.signal);
    } catch (cause) {
      if (!current.signal.aborted) setError((cause as Error).message);
    } finally {
      controller.current = null;
      if (!current.signal.aborted) setPending(false);
    }
  }

  function verify(slug: string, signal: AbortSignal) {
    return request<Repository>(
      new URLSearchParams({ repo: slug, repository: '1' }),
      token,
      signal,
    );
  }

  function browse(account: string, cursor?: string) {
    return run(async (signal) => {
      const params = new URLSearchParams({ owner: account });
      if (cursor) params.set('cursor', cursor);
      const result = await request<RepositoryPage>(params, token, signal);
      if (signal.aborted) return;
      setPage((previous) => {
        if (!cursor || !previous) return result;
        const repos = new Map(
          previous.repositories.map((repo) => [repo.slug, repo]),
        );
        for (const repo of result.repositories) repos.set(repo.slug, repo);
        return { ...result, repositories: [...repos.values()] };
      });
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (owner) {
      void browse(owner);
      return;
    }
    const slug = repositoryInput(value);
    if (!slug) {
      setError('owner, owner/repo 또는 GitHub 저장소 주소를 입력하세요.');
      return;
    }
    const listed = (target: string) =>
      changes.get(target) ?? existing.has(target);
    const duplicate = (target: string) =>
      setError(`${target} · 이미 편집 목록에 있는 저장소입니다.`);
    // An input already in the draft is answered without a request.
    if (listed(slug)) {
      duplicate(slug);
      return;
    }
    void run(async (signal) => {
      // A kingdom on the map needs no access check to return to the list.
      const repo = existing.has(slug) ? undefined : await verify(slug, signal);
      if (signal.aborted) return;
      // GitHub may answer with another canonical name than the one entered.
      const target = repo?.slug ?? slug;
      if (listed(target)) {
        duplicate(target);
        return;
      }
      // The input joins the same draft as the lists; 저장 applies it.
      if (repo) checked.current.set(target, repo);
      toggle(target, true);
      setValue('');
    });
  }

  function toggle(slug: string, selected: boolean) {
    if (sort.active) return;
    setChanges((items) => {
      const next = new Map(items);
      if (selected === existing.has(slug)) next.delete(slug);
      else next.set(slug, selected);
      return next;
    });
    if (!selected)
      setOrder(
        (current) =>
          current && {
            ...current,
            slugs: current.slugs.filter((item) => item !== slug),
          },
      );
  }

  const checked = useRef(new Map<string, Repository>());

  function saveChanges() {
    void run(async (signal) => {
      const verified = new Map<string, Repository>();
      const canonical = new Map<string, string>();
      const failed = new Map<string, boolean>();
      const errors: string[] = [];
      for (const [slug] of additions) {
        if (signal.aborted) return;
        try {
          // A direct input was checked when it joined the draft.
          const repo =
            checked.current.get(slug) ?? (await verify(slug, signal));
          if (!existing.has(repo.slug)) {
            verified.set(repo.slug, repo);
            canonical.set(slug, repo.slug);
          }
        } catch (cause) {
          if (signal.aborted) return;
          // A failed check is not a removal: the item stays selected to retry.
          failed.set(slug, true);
          errors.push(`${slug} · ${(cause as Error).message}`);
        }
      }
      if (signal.aborted) return;
      const slugs = editing.flatMap((slug) => {
        if (existing.has(slug)) return [slug];
        const verifiedSlug = canonical.get(slug);
        return verifiedSlug ? [verifiedSlug] : [];
      });
      if (
        !save(
          [...verified.values()],
          removals.map(([slug]) => slug),
          slugs,
        )
      ) {
        checked.current.clear();
        setOrder(undefined);
        setChanges(new Map());
        setError(
          '월드맵 구성이 바뀌었습니다. 목록을 확인한 뒤 다시 편집하세요.',
        );
        return;
      }
      setHistory(readHistory());
      if (!errors.length) {
        close();
        return;
      }
      setOrder(undefined);
      setChanges(failed);
      setError(errors.join('\n'));
    });
  }

  function forget(slugs: ReadonlySet<string>) {
    setHistory(forgetHistory(slugs, Boolean(token)));
  }

  // Both lists read the same pending changes and render the same state.
  function option(slug: string, restricted = false) {
    const included = existing.has(slug);
    const selected = changes.get(slug) ?? included;
    const note =
      selected !== included
        ? selected
          ? '추가 예정'
          : '제거 예정'
        : included
          ? '추가됨'
          : restricted
            ? '비공개'
            : '';
    return (
      <label
        key={slug}
        data-change={
          selected === included ? undefined : selected ? 'add' : 'remove'
        }
      >
        <input
          type="checkbox"
          checked={selected}
          onChange={(event) => toggle(slug, event.target.checked)}
        />
        <span>{slug}</span>
        {note && <small>{note}</small>}
      </label>
    );
  }

  return (
    <>
      <form
        className="token-form repository-form"
        onSubmit={submit}
        aria-busy={pending}
      >
        <input
          id="github-repository"
          aria-label="GitHub 계정 또는 저장소"
          placeholder="owner 또는 owner/repo"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          value={value}
          disabled={busy}
          onChange={(event) => {
            setValue(event.target.value);
            setPage(undefined);
            setError('');
          }}
          required
        />
        <button className="primary" type="submit" disabled={busy}>
          {owner ? '목록 보기' : '추가'}
        </button>
      </form>
      <div className="repository-results" ref={resultsRef}>
        {error && (
          <p className="fetch-error repository-error" role="alert">
            {error}
          </p>
        )}
        {(editing.length > 0 || changed) && (
          <>
            <div className="repository-history-heading">
              <span id="repository-edit-title">월드맵 왕국</span>
            </div>
            {editing.length > 0 ? (
              <ul
                className="repository-edit-list"
                role="list"
                aria-labelledby="repository-edit-title"
                {...sort.listProps}
              >
                {editing.map((slug, index) => (
                  <li
                    key={slug}
                    data-repository={slug}
                    data-dragging={sort.dragging === slug || undefined}
                    data-change={existing.has(slug) ? undefined : 'add'}
                  >
                    <button
                      className="repository-edit-handle repository-history-forget"
                      type="button"
                      aria-label={`${slug} 순서 변경, ${index + 1}/${editing.length}`}
                      aria-keyshortcuts="ArrowUp ArrowDown"
                      title="끌거나 위·아래 방향키로 이동"
                      disabled={pending || editing.length < 2}
                      onPointerDown={(event) => sort.start(event, index)}
                      onKeyDown={(event) => sort.keyboard(event, index)}
                      onContextMenu={(event) => event.preventDefault()}
                    >
                      <GripVertical size={16} aria-hidden="true" />
                    </button>
                    <span
                      className="repository-edit-glyph"
                      style={kingdomTheme(slug)}
                      aria-hidden="true"
                    >
                      <WorldArt sprite="palace" size={22} />
                    </span>
                    <button
                      className="repository-edit-name"
                      type="button"
                      title={slug}
                      aria-expanded={expandedName === slug}
                      disabled={busy}
                      onClick={() =>
                        setExpandedName((name) =>
                          name === slug ? undefined : slug,
                        )
                      }
                    >
                      {slug}
                    </button>
                    <button
                      className="repository-history-forget"
                      type="button"
                      aria-label={`${slug} 제거`}
                      title="목록에서 제거"
                      disabled={busy}
                      onClick={() => toggle(slug, false)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="repository-edit-empty">
                저장하면 월드맵이 비게 됩니다.
              </p>
            )}
            <span className="sr-only" aria-live="polite">
              {sort.announcement}
            </span>
          </>
        )}
        {recent.length > 0 && (
          <>
            <div className="repository-history-heading">
              <span id="repository-history-title">최근 사용한 저장소</span>
              <button
                className="text-button"
                type="button"
                disabled={pending || unused.size === 0}
                onClick={() => forget(unused)}
              >
                미사용 이력 삭제
              </button>
            </div>
            <fieldset
              className="repository-options"
              disabled={pending}
              aria-labelledby="repository-history-title"
            >
              {recent.map((slug) => (
                <div key={slug} className="repository-history-row">
                  {option(slug, remembered.get(slug)?.private)}
                  {unused.has(slug) && (
                    <button
                      className="repository-history-forget"
                      type="button"
                      aria-label={`${slug} 이력 삭제`}
                      title="이력 삭제"
                      onClick={() => forget(new Set([slug]))}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
            </fieldset>
          </>
        )}
        {page &&
          (page.repositories.length ? (
            <fieldset
              className="repository-options"
              disabled={pending}
              aria-label="저장소 선택"
            >
              {page.repositories.map((repo) => option(repo.slug, repo.private))}
            </fieldset>
          ) : (
            <p>
              {page.next
                ? '이 페이지에 표시할 저장소가 없습니다.'
                : '조회 가능한 저장소가 없습니다.'}
            </p>
          ))}
        {page?.next && owner && (
          <button
            className="text-button"
            disabled={pending}
            onClick={() => void browse(owner, page.next)}
          >
            더 보기
          </button>
        )}
      </div>
      <div className="repository-footer">
        {(page || changed || recent.length > 0) && (
          <div className="repository-actions">
            <span role="status">
              {changed
                ? `추가 ${additions.length}개 · 제거 ${removals.length}개${reordered ? ' · 순서 변경' : ''}`
                : '변경 없음'}
            </span>
            <button
              className="primary"
              type="button"
              disabled={busy || !changed}
              onClick={saveChanges}
            >
              저장
            </button>
          </div>
        )}
      </div>
    </>
  );
}
