import { contextBridge, ipcRenderer } from 'electron';
import { CHANNEL_LIST } from '../../shared/channels';

/**
 * The only bridge between the sandboxed renderer and the main process.
 * No Node.js or Electron objects are exposed - just one validated invoke().
 */
contextBridge.exposeInMainWorld('api', {
  invoke: (channel: string, payload?: unknown): Promise<unknown> => {
    if (!CHANNEL_LIST.includes(channel)) {
      return Promise.reject(new Error(`Blocked IPC channel: ${channel}`));
    }
    return ipcRenderer.invoke(channel, payload);
  },
});
