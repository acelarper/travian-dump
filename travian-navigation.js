'use strict';
(() => {
  // Add or reorder tools here. Paths are relative to this file; icons are optional.
  const PAGES = Object.freeze([
    { file: 'travian-clock.html', label: 'Clock', icon: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' },
    { file: 'travian-defence-planner.html', label: 'Defence', icon: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z"/><path d="m8 12 3 3 5-6"/>' },
    { file: 'travian-attack-preparation.html', label: 'Attack prep', icon: '<path d="m4 3 5 2 11 15-3 1L5 8 4 3Zm16 0-5 2-4 5m-2 3-5 7 3 1 4-5M3 16l5 4m8-1 5-3"/>' },
    { file: 'leaders.html', label: 'Leaders', icon: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v3"/>' },
    { file: 'travian-merchant-calculator.html', label: 'Merchants', icon: '<path d="M3 5h2l2 11h11l3-8H6"/><circle cx="9" cy="20" r="1"/><circle cx="17" cy="20" r="1"/>' },
    { file: 'travian-trade-route-verifier.html', label: 'Trade route verifier', icon: '<circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h7a3 3 0 0 1 0 6h-4a3 3 0 0 0 0 6h7"/>' },
    { file: 'travian-feeding-checker.html', label: 'Feeding', icon: '<path d="M12 21V4m0 7c-5 0-7-3-7-7 5 0 7 3 7 7Zm0 6c5 0 7-3 7-7-5 0-7 3-7 7Z"/>' },
    { file: 'travian-diet-hub.html', label: 'Diet hub', icon: '<path d="m3 11 9-7 9 7M5 10v10h14V10M12 18v-7m0 4c-3 0-4-2-4-4 3 0 4 2 4 4Zm0 2c3 0 4-2 4-4-3 0-4 2-4 4Z"/>' },
    { file: 'travian-zero-loss-calculator.html', label: 'Zero loss', icon: '<path d="M20 5a5 5 0 0 0-8 1 5 5 0 0 0-8-1c-4 5 2 10 8 15 6-5 12-10 8-15Z"/><path d="m8 11 3 3 5-5"/>' },
    { file: 'artifact-preview.html', label: 'Artefacts', icon: '<path d="m12 3 3 6 6 3-6 3-3 6-3-6-6-3 6-3Z"/>' }
  ]);
  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = { PAGES };
    return;
  }

  const script = document.currentScript || document.getElementById('travian-tools-script');
  if (!script?.src) throw new Error('Load travian-navigation.js with a script element.');
  const source = new URL(script.src), current = new URL(location.href);
  const pages = PAGES.map(page => {
    if (typeof page.file !== 'string' || !page.file.trim() || typeof page.label !== 'string' || !page.label.trim()) {
      throw new Error('Each navigation tool needs a file and a label.');
    }
    return { ...page, url: new URL(page.file, source) };
  });
  const active = pages.find(page => page.url.origin === current.origin && page.url.pathname === current.pathname)
    || pages.find(page => page.file === script.dataset.page);

  const CSS = `
body[data-travian-navigation]{padding-left:216px}
.travian-tools-sidebar,.travian-tools-mobile{box-sizing:border-box;color:#edf2f5;font:13px/1.5 "Segoe UI",system-ui,sans-serif}
.travian-tools-sidebar{position:fixed;inset:0 auto 0 0;z-index:80;width:216px;padding:28px 16px;background:#10161c;border-right:1px solid #29323b;overflow-y:auto}
.travian-tools-brand{display:flex;align-items:center;gap:11px;padding:0 10px 28px}
.travian-tools-mark{display:grid;place-items:center;width:34px;height:34px;border:1px solid #3c5a50;border-radius:10px;background:#1a3028;color:#b0dfcf;font-size:18px;font-weight:650}
.travian-tools-brand strong{display:block;color:#edf2f5;font-size:15px;font-weight:600;letter-spacing:-.3px}
.travian-tools-brand small{display:block;color:#8995a2;font-size:11px;letter-spacing:.04em}
.travian-tools-links{display:flex;flex-direction:column;gap:5px;margin:0;padding:0}
.travian-tools-links a{box-sizing:border-box;display:flex;align-items:center;gap:12px;min-height:44px;padding:11px 13px;border:1px solid transparent;border-radius:9px;color:#a8b3bf;background:transparent;font:500 13px/1.5 "Segoe UI",system-ui,sans-serif;text-decoration:none;white-space:nowrap}
.travian-tools-links a:hover{color:#f0f5f7;background:#1b252e;text-decoration:none}
.travian-tools-links a[aria-current="page"]{color:#b0dfcf;background:#1c3028;border-color:#335246}
.travian-tools-links svg{display:block;width:18px;height:18px;flex-shrink:0;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.travian-tools-links a:focus-visible,.travian-tools-mobile summary:focus-visible{outline:2px solid #b0dfcf;outline-offset:3px}
.travian-tools-mobile{display:none}
@media(max-width:1100px){
  body[data-travian-navigation]{padding-left:0}
  .travian-tools-sidebar{display:none}
  .travian-tools-mobile{display:block;position:sticky;top:0;z-index:80;margin:0;background:#10161c;border-bottom:1px solid #29323b}
  .travian-tools-mobile>summary{box-sizing:border-box;display:flex;align-items:center;gap:11px;min-height:56px;padding:13px 20px;list-style:none;color:#edf2f5;font:600 13px/1.5 "Segoe UI",system-ui,sans-serif;cursor:pointer}
  .travian-tools-mobile>summary::-webkit-details-marker{display:none}
  .travian-tools-mobile>summary::marker{content:""}
  .travian-tools-mobile>summary svg{width:18px;height:18px;fill:none;stroke:#b0dfcf;stroke-width:1.6;stroke-linecap:round}
  .travian-tools-current{margin-left:auto;color:#9eacb9;font-size:12px;font-weight:400}
  .travian-tools-mobile[open]>summary{margin-bottom:0}
  .travian-tools-mobile>.travian-tools-links{position:absolute;top:100%;left:0;right:0;max-height:calc(100dvh - 56px);overflow-y:auto;padding:10px 12px 14px;background:#10161c;border-bottom:1px solid #334039;box-shadow:0 16px 30px #0006}
}
@media print{
  body[data-travian-navigation]{padding-left:0}
  .travian-tools-sidebar,.travian-tools-mobile{display:none!important}
}
`;
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function icon(markup) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = markup || '<rect x="4" y="4" width="16" height="16" rx="3"/>';
    return svg;
  }
  function links() {
    const nav = element('nav', 'travian-tools-links');
    nav.setAttribute('aria-label', 'Travian tools');
    for (const page of pages) {
      const link = element('a');
      link.href = page.url.href;
      if (page === active) link.setAttribute('aria-current', 'page');
      link.append(icon(page.icon), element('span', '', page.label));
      nav.append(link);
    }
    return nav;
  }
  function mount() {
    document.getElementById('travian-tools-style')?.remove();
    for (const old of document.querySelectorAll('.travian-tools-sidebar, .travian-tools-mobile')) old.remove();
    const style = element('style', '', CSS);
    style.id = 'travian-tools-style';
    document.head.append(style);

    const sidebar = element('aside', 'travian-tools-sidebar');
    sidebar.setAttribute('aria-label', 'Travian tools sidebar');
    const brand = element('div', 'travian-tools-brand');
    const mark = element('span', 'travian-tools-mark', 'T');
    mark.setAttribute('aria-hidden', 'true');
    const title = element('div');
    title.append(element('strong', '', 'Travian'), element('small', '', 'Tools'));
    brand.append(mark, title);
    sidebar.append(brand, links());

    const mobile = element('details', 'travian-tools-mobile'), summary = element('summary');
    summary.append(icon('<path d="M4 6h16M4 12h16M4 18h16"/>'), element('span', '', 'Travian tools'),
      element('span', 'travian-tools-current', active?.label || 'Tools'));
    mobile.append(summary, links());
    document.body.setAttribute('data-travian-navigation', 'true');
    document.body.prepend(sidebar, mobile);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
