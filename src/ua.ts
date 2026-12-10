/** Electron's user agent minus the "Electron/x" and "<app>/x" tokens, so sites see the Chrome it's built on. */
export function plainChromeUA(ua: string, appName: string): string {
  const esc = appName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return ua.replace(new RegExp(`\\s(Electron|${esc})\\/\\S+`, 'gi'), '').replace(/\s{2,}/g, ' ').trim();
}
