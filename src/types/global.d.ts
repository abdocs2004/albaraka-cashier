export {};

declare global {
  interface Window {
    /** Exposed by electron/preload/preload.ts - the only bridge to the main process. */
    api: { invoke(channel: string, payload?: unknown): Promise<unknown> };
  }
}
