document.documentElement.dataset.snddExt = 'content-script-ran';
// Lets the smoke test ask the background script for tab work, like SN Utils' slash commands do.
window.addEventListener('message', (e) => { if (e.source === window && e.data && e.data.sndd) chrome.runtime.sendMessage(e.data.sndd); });
