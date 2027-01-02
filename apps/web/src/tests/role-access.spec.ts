import { describe, it, expect } from 'vitest';
import {
  PAGE_ACCESS,
  USER_ROLES,
  canPerformAction,
  canViewPage,
  isViewOnlyPage,
  type PageUcId,
} from '../shared/access/access-matrix';
import { getNavigationFor } from '../shared/access/navigation';

// SRS-36 §6.2 / §10.2 dengan akses baca audit operasional UJI dari Phase 06 v2.
const EXPECTED: Record<string, string[]> = {
  PURCHASING: ['UC-01', 'UC-02', 'UC-04', 'UC-05', 'UC-06', 'UC-07', 'UC-08', 'UC-15'],
  WAREHOUSE: ['UC-03', 'UC-04', 'UC-05', 'UC-07', 'UC-09', 'UC-10', 'UC-11', 'UC-12', 'UC-13', 'UC-14', 'UC-15'],
  PRODUCTION: ['UC-06', 'UC-15'],
  MANAGEMENT: ['UC-08', 'UC-13', 'UC-14', 'UC-15'],
};

describe('Matriks halaman UJI per role (SRS-36 §6.2)', () => {
  it('hanya mengenal empat role, tanpa ADMIN', () => {
    expect([...USER_ROLES].sort()).toEqual(['MANAGEMENT', 'PRODUCTION', 'PURCHASING', 'WAREHOUSE']);
    expect(canViewPage('ADMIN' as never, 'UC-01', 'UJI')).toBe(false);
  });

  it.each(Object.entries(EXPECTED))('akses halaman %s sesuai matriks', (role, ucs) => {
    expect([...PAGE_ACCESS[role as keyof typeof PAGE_ACCESS]].sort()).toEqual([...ucs].sort());
    for (let n = 1; n <= 15; n += 1) {
      const uc = `UC-${String(n).padStart(2, '0')}`;
      expect(canViewPage(role as never, uc, 'UJI')).toBe(ucs.includes(uc));
    }
  });

  it('mode ACTUAL tidak memberi akses apa pun', () => {
    for (const role of USER_ROLES) {
      for (const uc of PAGE_ACCESS[role]) expect(canViewPage(role, uc, 'ACTUAL')).toBe(false);
    }
  });

  it('role atau use case kosong ditolak', () => {
    expect(canViewPage(null, 'UC-01', 'UJI')).toBe(false);
    expect(canViewPage('PURCHASING', undefined, 'UJI')).toBe(false);
  });

  it('PMD-12 membuka aksi UC-11/UC-12 hanya untuk role yang berhak', () => {
    expect(isViewOnlyPage('UC-11')).toBe(false);
    expect(isViewOnlyPage('UC-12')).toBe(false);
    expect(isViewOnlyPage('UC-09')).toBe(false);
    for (const role of USER_ROLES) {
      const allowed = role === 'WAREHOUSE';
      expect(canPerformAction(role, 'UC-12', 'run_reconciliation', 'UJI')).toBe(allowed);
      expect(canPerformAction(role, 'UC-11', 'upload_evidence', 'UJI')).toBe(allowed);
      expect(canPerformAction(role, 'UC-11', 'download_evidence', 'UJI')).toBe(allowed);
    }
  });

  it('aksi impor hanya untuk role dan halaman yang diizinkan', () => {
    expect(canPerformAction('WAREHOUSE', 'UC-09', 'import', 'UJI')).toBe(true);
    expect(canPerformAction('WAREHOUSE', 'UC-09', 'validate', 'UJI')).toBe(true);
    expect(canPerformAction('WAREHOUSE', 'UC-09', 'cancel', 'UJI')).toBe(true);
    expect(canPerformAction('WAREHOUSE', 'UC-09', 'commit', 'UJI')).toBe(true);
    expect(canPerformAction('MANAGEMENT', 'UC-09', 'import', 'UJI')).toBe(false);
    expect(canPerformAction('MANAGEMENT', 'UC-09', 'commit', 'UJI')).toBe(false);
    expect(canPerformAction('WAREHOUSE', 'UC-15', 'import', 'UJI')).toBe(false);
    expect(canPerformAction('WAREHOUSE', 'UC-09', 'view', 'ACTUAL')).toBe(false);
  });
});

describe('Navigasi per role', () => {
  const ucsFor = (role: Parameters<typeof getNavigationFor>[0]) =>
    getNavigationFor(role, 'UJI')
      .flatMap((g) => g.items)
      .map((i) => i.ucId)
      .filter(Boolean) as PageUcId[];

  it.each(Object.entries(EXPECTED))('menu %s hanya memuat halaman yang diizinkan', (role, ucs) => {
    expect(ucsFor(role as never).sort()).toEqual([...ucs].sort());
  });

  it('Beranda selalu tampil dan grup kosong disembunyikan', () => {
    const nav = getNavigationFor('PRODUCTION', 'UJI');
    expect(nav.flatMap((g) => g.items).some((i) => i.path === '/')).toBe(true);
    expect(nav.map((g) => g.title)).toEqual(['Utama', 'Kebutuhan Produksi', 'Pengawasan']);
  });

  it('mode ACTUAL hanya menyisakan Beranda', () => {
    const items = getNavigationFor('WAREHOUSE', 'ACTUAL').flatMap((g) => g.items);
    expect(items.map((i) => i.path)).toEqual(['/']);
  });

  it('tidak memuat rute atau menu validasi impor mandiri (UC-16 adalah fungsi internal)', () => {
    for (const role of USER_ROLES) {
      expect(
        getNavigationFor(role, 'UJI')
          .flatMap((g) => g.items)
          .some((i) => i.path === '/imports/validation'),
      ).toBe(false);
    }
  });
});
