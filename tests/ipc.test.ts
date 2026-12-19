import { describe, expect, it, vi } from 'vitest';
import { CHANNELS, CHANNEL_LIST } from '../shared/channels';
import { registerHandlers } from '../electron/ipc/handlers';
import { IpcRouter } from '../electron/ipc/router';
import { isTrustedUrl } from '../electron/ipc/trust';
import { GENERIC_ERROR_MESSAGE } from '../electron/core/errors';
import { createTestApp } from './helpers';

function setup(savePath: string | null = null) {
  const app = createTestApp();
  const ui = {
    chooseSavePath: vi.fn(async () => savePath), chooseFolder: vi.fn(async () => null), chooseOpenFile: vi.fn(async () => null), pickImage: vi.fn(async () => null),
    printHtml: vi.fn(async () => ({ printed: true })), setAutoLaunch: vi.fn(), restartApp: vi.fn(),
  };
  const router = new IpcRouter(app.container, ui);
  registerHandlers(router);
  return { ...app, router, ui };
}
const login = (r: IpcRouter, id: number, u: string, p: string) => r.dispatch(CHANNELS.authLogin, id, { username: u, password: p });

describe('IPC router', () => {
  it('registers exactly the channels in the shared allow-list', () => {
    const { router } = setup();
    expect(router.channels().sort()).toEqual([...CHANNEL_LIST].sort());
  });

  it('public channels work without a session', async () => {
    const { router } = setup();
    const r = await router.dispatch(CHANNELS.appInfo, 1, undefined);
    expect(r).toMatchObject({ ok: true, data: { shopName: 'مخبز وحلويات البركة', firstRun: true } });
  });

  it('first-run flag flips after the welcome screen is completed', async () => {
    const { router } = setup();
    await router.dispatch(CHANNELS.appCompleteWelcome, 1, undefined);
    expect(await router.dispatch(CHANNELS.appInfo, 1, undefined)).toMatchObject({ data: { firstRun: false } });
  });

  it('protected channels reject unauthenticated callers', async () => {
    const { router } = setup();
    for (const ch of [CHANNELS.appStats, CHANNELS.usersList, CHANNELS.reportsSummary, CHANNELS.reportsExportExcel]) {
      const r = await router.dispatch(ch, 1, { dateFrom: '2026-10-01', dateTo: '2026-10-01' });
      expect(r).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    }
  });

  it('cashier is forbidden from admin channels, admin is allowed', async () => {
    const { router } = setup();
    await login(router, 2, 'cashier', 'Cashier@123');
    await login(router, 1, 'admin', 'Admin@123');
    const f = { dateFrom: '2026-09-01', dateTo: '2026-10-01' };
    for (const [ch, payload] of [[CHANNELS.usersList, undefined], [CHANNELS.reportsSummary, f], [CHANNELS.reportsExportExcel, f], [CHANNELS.reportsFilterOptions, undefined]] as const) {
      expect(await router.dispatch(ch, 2, payload)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect((await router.dispatch(ch, 1, payload)).ok).toBe(true);
    }
    expect((await router.dispatch(CHANNELS.appStats, 2, undefined)).ok).toBe(true);
  });

  it('validates payloads with Arabic messages and field details', async () => {
    const { router } = setup();
    await login(router, 1, 'admin', 'Admin@123');
    const bad = await router.dispatch(CHANNELS.reportsSummary, 1, { dateFrom: 'yesterday', dateTo: '2026-10-01' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'VALIDATION', message: 'صيغة التاريخ غير صحيحة' } });
    const reversed = await router.dispatch(CHANNELS.reportsSummary, 1, { dateFrom: '2026-10-02', dateTo: '2026-10-01' });
    expect(reversed).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    const junk = await router.dispatch(CHANNELS.reportsSummary, 1, 'DROP TABLE users');
    expect(junk.ok).toBe(false);
  });

  it('unknown channels are rejected', async () => {
    const { router } = setup();
    expect(await router.dispatch('fs:readFile', 1, '/etc/passwd')).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('unexpected errors never leak internals to the renderer', async () => {
    const { router, container } = setup();
    const logged = vi.spyOn(container.logger, 'error');
    router.register({ channel: 'test:boom', access: 'public', schema: null, run: () => { throw new Error('SQLITE_CORRUPT: /secret/path.db stack...'); } });
    const r = await router.dispatch('test:boom', 1, undefined);
    expect(r).toEqual({ ok: false, error: { code: 'UNEXPECTED', message: GENERIC_ERROR_MESSAGE } });
    expect(JSON.stringify(r)).not.toContain('secret');
    expect(logged).toHaveBeenCalled();
  });

  it('SQL-injection style input is just data', async () => {
    const { router, db } = setup();
    const r = await login(router, 1, "admin' OR '1'='1", "' OR '1'='1");
    expect(r).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    expect((db.prepare('SELECT COUNT(*) c FROM users').get() as { c: number }).c).toBe(3);
  });

  it('only the app origin is a trusted IPC sender', () => {
    expect(isTrustedUrl('file:///C:/Program Files/AlBarakaPOS/resources/app/dist/renderer/index.html', undefined)).toBe(true);
    expect(isTrustedUrl('https://evil.example.com/', undefined)).toBe(false);
    expect(isTrustedUrl('http://localhost:5173/', 'http://localhost:5173')).toBe(true);
    expect(isTrustedUrl('http://localhost:5173/', undefined)).toBe(false);
  });

  it('Excel export: cancelled dialog saves nothing', async () => {
    const { router } = setup(null);
    await login(router, 1, 'admin', 'Admin@123');
    const r = await router.dispatch(CHANNELS.reportsExportExcel, 1, { dateFrom: '2026-09-01', dateTo: '2026-10-01' });
    expect(r).toEqual({ ok: true, data: { saved: false } });
  });
});
