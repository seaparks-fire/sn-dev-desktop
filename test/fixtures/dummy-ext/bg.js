// Like SN Utils: opens its pages and sites in new tabs, and closes tabs it's done with.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.open) chrome.tabs.create({ url: msg.open.startsWith('http') ? msg.open : chrome.runtime.getURL(msg.open), active: true });
  if (msg.close && sender.tab) chrome.tabs.remove(sender.tab.id);
});
