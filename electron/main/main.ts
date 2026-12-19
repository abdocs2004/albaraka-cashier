import path from 'node:path';
import { app, session } from 'electron';
import { openDatabase, runMigrations } from '../database/connection';
import { isDatabaseSeeded, seedDatabase } from '../database/seed/seed';
import { createLogger } from '../core/logger';
import { createContainer } from '../app/container';
import { applyPendingRestore } from '../modules/backup/backup.service';
import { IpcRouter } from '../ipc/router';
import { registerHandlers } from '../ipc/handlers';
import { bindIpc, createUiBridge } from '../ipc/electron-glue';
import { createMainWindow } from './window';

const devServerUrl = process.env.NODE_ENV === 'development' ? 'http://localhost:5173' : undefined;

// Data lives in the OS user-data folder (AppData\Roaming\AlBarakaPOS on Windows), never in the install folder.
const dataDir = process.env.ALBARAKA_DATA_DIR ? path.resolve(process.env.ALBARAKA_DATA_DIR) : app.getPath('userData');
const dbPath = path.join(dataDir, 'database', 'albaraka.db');
const backupsDir = path.join(dataDir, 'backups');
const logger = createLogger(path.join(dataDir, 'logs'), Boolean(devServerUrl));

process.on('uncaughtException', (error) => logger.error('uncaughtException', error));
process.on('unhandledRejection', (reason) => logger.error('unhandledRejection', reason));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(() => {
    try {
      const restored = applyPendingRestore(dbPath); // swap in a staged backup before the DB is opened
      const db = openDatabase(dbPath);
      runMigrations(db);
      if (!isDatabaseSeeded(db)) {
        logger.info('seeding demo data');
        seedDatabase(db);
      }
      const container = createContainer({ db, logger, appVersion: app.getVersion(), paths: { dbPath, backupsDir } });
      if (restored) {
        logger.info('backup restored');
        container.audit.log({ userId: null, username: 'system', action: 'BACKUP_RESTORED', entity: 'backup', details: 'تمت استعادة النسخة الاحتياطية وإعادة تشغيل النظام' });
      }
      const ui = createUiBridge();
      ui.setAutoLaunch(container.settings.get().autoLaunch);
      const router = new IpcRouter(container, ui);
      registerHandlers(router);
      bindIpc(router, devServerUrl);

      // Daily automatic backup (when enabled): check at startup and every 30 minutes.
      const autoBackup = () => container.backup.runAutoIfDue().catch((e) => logger.error('auto backup failed', e));
      void autoBackup();
      const timer = setInterval(() => void autoBackup(), 30 * 60_000);

      // Content-Security-Policy for the packaged renderer (the dev server needs inline/eval for HMR).
      if (!devServerUrl) {
        session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
          callback({
            responseHeaders: {
              ...details.responseHeaders,
              'Content-Security-Policy': ["default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-src 'self' data: about:"],
            },
          });
        });
      }
      session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

      createMainWindow(devServerUrl, path.join(__dirname, '../preload/preload.js'), path.join(__dirname, '../../dist/renderer/index.html'));
      app.on('before-quit', () => { clearInterval(timer); db.close(); });
    } catch (error) {
      logger.error('startup failed', error);
      app.quit();
    }
  });
  app.on('window-all-closed', () => app.quit());
}
