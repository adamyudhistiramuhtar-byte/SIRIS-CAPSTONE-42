import { createApp, watch } from 'vue';
import App from './app/App.vue';
import { router } from './router/index.js';
import './assets/main.css';
import { restoreAuthenticatedSession, sessionStore } from './shared/session/session-context';
import { setForbiddenHandler, setUnauthorizedHandler } from './shared/api/client';

function expireSession() {
  const current = router.currentRoute.value;
  sessionStore.clearAccount();
  if (current.name === 'login') return;
  void router.replace({
    name: 'login',
    query: {
      reason: 'session-expired',
      ...(current.fullPath && current.fullPath !== '/' ? { redirect: current.fullPath } : {}),
    },
  });
}

setUnauthorizedHandler(expireSession);
setForbiddenHandler(() => {
  if (sessionStore.state.accountId) void restoreAuthenticatedSession(expireSession);
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && sessionStore.state.accountId) {
    void restoreAuthenticatedSession(expireSession);
  }
});

watch(() => [sessionStore.state.accountId, sessionStore.state.expiresAt] as const, ([account, expiresAt], _, onCleanup) => {
  if (!account || !expiresAt) return;
  const delay = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(delay)) return;
  const timer = setTimeout(async () => {
    const restored = await restoreAuthenticatedSession(expireSession);
    if (!restored && sessionStore.state.accountId === account && sessionStore.state.expiresAt === expiresAt) {
      expireSession();
    }
  }, Math.max(0, delay));
  onCleanup(() => clearTimeout(timer));
});

void restoreAuthenticatedSession().finally(() => {
  const app = createApp(App);
  app.use(router);
  app.mount('#app');
});
