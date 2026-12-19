import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, nativeImage, type IpcMainInvokeEvent } from 'electron';
import { CHANNEL_LIST } from '../../shared/channels';
import { BusinessRuleError } from '../core/errors';
import { IpcRouter, type UiBridge } from './router';
import { isTrustedUrl } from './trust';

const focusedWindow = () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Native OS interactions. The renderer can only trigger these through validated IPC handlers. */
export function createUiBridge(): UiBridge {
  return {
    async chooseSavePath({ defaultName, extension, title }) {
      const win = focusedWindow();
      const opts = { title, defaultPath: defaultName, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] };
      const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      return r.canceled || !r.filePath ? null : r.filePath;
    },
    async chooseFolder(title) {
      const win = focusedWindow();
      const opts = { title, properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] };
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    },
    async chooseOpenFile({ title, extensions }) {
      const win = focusedWindow();
      const opts = { title, properties: ['openFile'] as 'openFile'[], filters: [{ name: extensions.join(', '), extensions }] };
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    },
    async pickImage({ title, maxSize }) {
      const win = focusedWindow();
      const opts = { title, properties: ['openFile'] as 'openFile'[], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] };
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      const file = r.filePaths[0];
      if (r.canceled || !file) return null;
      if (fs.statSync(file).size > MAX_IMAGE_BYTES) throw new BusinessRuleError('حجم الصورة كبير جداً (الحد الأقصى 8 ميجابايت).');
      const img = nativeImage.createFromPath(file);
      if (img.isEmpty()) throw new BusinessRuleError('تعذر قراءة الصورة.');
      const { width, height } = img.getSize();
      const scale = Math.min(1, maxSize / Math.max(width, height));
      const small = scale < 1 ? img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' }) : img;
      return path.extname(file).toLowerCase() === '.png'
        ? `data:image/png;base64,${small.toPNG().toString('base64')}`
        : `data:image/jpeg;base64,${small.toJPEG(82).toString('base64')}`;
    },
    async printHtml(html, { widthMm, silent, landscape }) {
      // Loaded from a temp file (not a data: URL) so large embedded logos never hit URL length limits.
      const tmpFile = path.join(os.tmpdir(), `albaraka-print-${process.pid}-${Date.now()}.html`);
      fs.writeFileSync(tmpFile, html, 'utf8');
      const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
      try {
        await win.loadFile(tmpFile);
        const printers = await win.webContents.getPrintersAsync();
        if (printers.length === 0) {
          // No printer installed: offer a PDF instead of failing silently.
          const parent = focusedWindow();
          const opts = { title: 'لا توجد طابعة - حفظ كملف PDF', defaultPath: 'AlBarakaPOS.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] };
          const r = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
          if (r.canceled || !r.filePath) return { printed: false };
          const pdf = await win.webContents.printToPDF({
            ...(widthMm ? { pageSize: { width: widthMm / 25.4, height: 11.69 } } : { pageSize: 'A4' as const }), landscape: Boolean(landscape), printBackground: true,
          });
          fs.writeFileSync(r.filePath, pdf);
          return { printed: false, pdfPath: r.filePath };
        }
        return await new Promise((resolve, reject) => {
          win.webContents.print(
            { silent, printBackground: true, landscape: Boolean(landscape), margins: { marginType: 'none' }, ...(widthMm ? { pageSize: { width: widthMm * 1000, height: 297000 } } : {}) },
            (success, reason) => {
              if (success) resolve({ printed: true });
              else if (/cancel/i.test(reason)) resolve({ printed: false });
              else reject(new BusinessRuleError('تعذرت الطباعة. تأكد من توصيل الطابعة وتشغيلها ثم أعد المحاولة.'));
            },
          );
        });
      } finally {
        if (!win.isDestroyed()) win.destroy();
        fs.rmSync(tmpFile, { force: true });
      }
    },
    setAutoLaunch(enabled) {
      app.setLoginItemSettings({ openAtLogin: enabled });
    },
    restartApp() {
      setTimeout(() => { app.relaunch(); app.exit(0); }, 800);
    },
  };
}

export function bindIpc(router: IpcRouter, devServerUrl: string | undefined): void {
  for (const channel of router.channels()) {
    if (!CHANNEL_LIST.includes(channel)) throw new Error(`Channel ${channel} missing from shared allow-list`);
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, raw: unknown) => {
      const url = event.senderFrame?.url ?? '';
      if (!isTrustedUrl(url, devServerUrl)) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'مصدر الطلب غير موثوق.' } };
      }
      return router.dispatch(channel, event.sender.id, raw);
    });
  }
}
