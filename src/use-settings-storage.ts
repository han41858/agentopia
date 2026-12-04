import { useEffect } from 'react';
import { readToken, settingsKey } from './settings.ts';

export function useSettingsStorage(restore: (token: string) => void) {
  useEffect(() => {
    function restoreToken(event: StorageEvent) {
      if (
        event.storageArea === localStorage &&
        (event.key === null || event.key === settingsKey)
      )
        restore(readToken());
    }
    function restoreCachedPage(event: PageTransitionEvent) {
      if (event.persisted) restore(readToken());
    }
    window.addEventListener('storage', restoreToken);
    window.addEventListener('pageshow', restoreCachedPage);
    return () => {
      window.removeEventListener('storage', restoreToken);
      window.removeEventListener('pageshow', restoreCachedPage);
    };
  }, [restore]);
}
