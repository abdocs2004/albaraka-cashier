/** Origins the renderer may legitimately be served from. Kept free of Electron imports so it is unit-testable. */
export function isTrustedUrl(url: string, devServerUrl: string | undefined): boolean {
  if (devServerUrl && url.startsWith(devServerUrl)) return true;
  return url.startsWith('file://');
}
