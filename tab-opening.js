'use strict';

// Classic-script build of farm-planner/public/tab-opening.js for standalone pages.
function openRemainingTabs(urls, startIndex, openWindow) {
  if (!Array.isArray(urls) || !Number.isInteger(startIndex) || startIndex < 0 ||
      startIndex > urls.length || typeof openWindow !== 'function') {
    throw new Error('Invalid tab batch. Close this dialog and choose the villages again.');
  }
  const destinations = urls.map(value => {
    if (typeof value !== 'string') throw new Error('A village link is missing. Reload the planner before opening tabs.');
    const url = new URL(value);
    if (url.protocol !== 'https:') throw new Error('Only HTTPS village links can be opened.');
    return url.href;
  });
  let nextIndex = startIndex;
  while (nextIndex < destinations.length) {
    let tab = null;
    try {
      // A blank tab gives us a handle to detect blocking. The noopener window
      // feature returns null even on success, so sever the opener before navigating.
      tab = openWindow('about:blank', '_blank');
      if (!tab) return { nextIndex, blocked: true, error: null };
      tab.opener = null;
      const referrer = tab.document.createElement('meta');
      referrer.name = 'referrer';
      referrer.content = 'no-referrer';
      tab.document.head.appendChild(referrer);
      tab.location.replace(destinations[nextIndex]);
      nextIndex++;
    } catch (error) {
      let message = `Could not open the next village tab: ${error?.message || String(error)}.`;
      if (tab) {
        try {
          tab.close();
        } catch (closeError) {
          message += ` Close the unfinished blank tab manually: ${closeError?.message || String(closeError)}.`;
        }
      }
      return { nextIndex, blocked: false, error: message };
    }
  }
  return { nextIndex, blocked: false, error: null };
}
