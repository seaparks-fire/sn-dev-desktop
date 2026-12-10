// Preload for Outlook / Teams / Claude. Routes the page's web notifications through the app, so we control
// the sound, badges and click-to-open. Runs isolated; the shim below is installed into the page itself.
import { contextBridge, ipcRenderer, webFrame } from 'electron';

contextBridge.exposeInMainWorld('__sndd', {
  notify: (n: { title: string; body: string; tag: string }) => ipcRenderer.invoke('webapp:notify', n),
});
ipcRenderer.on('webapp:click', (_e, id: string) => {
  void webFrame.executeJavaScript(`window.__snddClick && window.__snddClick(${JSON.stringify(id)})`);
});

void webFrame.executeJavaScript(`(() => {
  if (window.__snddShim) return;
  window.__snddShim = true;
  const live = new Map();
  window.__snddClick = (id) => {
    const n = live.get(id);
    if (!n) return;
    window.focus();
    const ev = new Event('click');
    if (typeof n.onclick === 'function') n.onclick(ev);
    n.dispatchEvent(ev);
  };
  class AppNotification extends EventTarget {
    constructor(title, options = {}) {
      super();
      this.title = String(title);
      this.body = String(options.body || '');
      this.tag = String(options.tag || '');
      this.data = options.data;
      this.onclick = this.onclose = this.onshow = this.onerror = null;
      window.__sndd.notify({ title: this.title, body: this.body, tag: this.tag }).then((id) => {
        if (!id) return;
        live.set(id, this);
        if (live.size > 200) live.delete(live.keys().next().value);
        if (typeof this.onshow === 'function') this.onshow(new Event('show'));
      });
    }
    close() {}
    static get permission() { return 'granted'; }
    static requestPermission(cb) { if (typeof cb === 'function') cb('granted'); return Promise.resolve('granted'); }
    static get maxActions() { return 0; }
  }
  window.Notification = AppNotification;
  // Pages that show notifications through their service worker registration get the same treatment.
  if (window.ServiceWorkerRegistration) {
    ServiceWorkerRegistration.prototype.showNotification = function (title, options) { new AppNotification(title, options); return Promise.resolve(); };
  }
})()`);
