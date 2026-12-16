import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import HomePage from '../pages/HomePage.vue';
import { DEFAULT_UJI_CONTEXT, sessionStore } from '../shared/session/session-context';

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
});

function mountHome() {
  return mount(HomePage, { global: { plugins: [router] } });
}

describe('Beranda: pintasan per role (SRS-46)', () => {
  beforeEach(() => {
    sessionStore.setAccount(DEFAULT_UJI_CONTEXT);
  });

  afterEach(() => {
    sessionStore.setAccount(DEFAULT_UJI_CONTEXT);
  });

  it('PURCHASING hanya melihat pintasan operasional yang diizinkan', () => {
    const text = mountHome().text();
    expect(text).toContain('UC-01');
    expect(text).toContain('UC-04');
    expect(text).toContain('UC-06');
    expect(text).toContain('UC-08');
    expect(text).not.toContain('UC-09');
    expect(text).not.toContain('UC-12');
  });

  it('WAREHOUSE melihat pintasan persediaan tanpa UC-01', () => {
    sessionStore.setRole('WAREHOUSE');
    const text = mountHome().text();
    expect(text).toContain('UC-09');
    expect(text).toContain('UC-12');
    expect(text).toContain('UC-13');
    expect(text).not.toContain('UC-01');
    expect(text).not.toContain('UC-06');
  });

  it('PRODUCTION hanya melihat pintasan Kebutuhan Material Work Order', () => {
    sessionStore.setRole('PRODUCTION');
    const text = mountHome().text();
    expect(text).toContain('Alur Kerja Utama');
    expect(text).toContain('UC-06');
    expect(text).not.toContain('UC-01');
    expect(text).not.toContain('UC-09');
  });
});
