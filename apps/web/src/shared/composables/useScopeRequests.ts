import { onScopeDispose } from 'vue';
import { sessionStore } from '../session/session-context';

/** Abort per operation and discard late replies even if a transport ignores abort. */
export function useScopeRequests(reset?: () => void) {
  const active = new Map<string, AbortController>();

  function cancel(channel: string) {
    active.get(channel)?.abort();
    active.delete(channel);
  }

  function clear() {
    for (const channel of active.keys()) cancel(channel);
  }

  function start(channel: string) {
    cancel(channel);
    const controller = new AbortController();
    active.set(channel, controller);
    return { signal: controller.signal, current: () => !controller.signal.aborted };
  }

  const unsubscribe = sessionStore.onContextReset(() => {
    clear();
    reset?.();
  });
  onScopeDispose(() => {
    clear();
    unsubscribe();
  });

  return { start, cancel };
}
