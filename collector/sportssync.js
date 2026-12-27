// Runs on sportssync.asia/tournament/index and reads the tournament cards shown there (layout since Dec 2026).
async () => {
  for (let i = 0; i < 20 && !document.querySelector('.dr-event'); i++) await new Promise(r => setTimeout(r, 500));
  const tx = (el, q) => (el.querySelector(q)?.textContent || '').replace(/\s+/g, ' ').trim(), seen = new Map();
  for (const c of document.querySelectorAll('.dr-event')) {
    const id = (c.querySelector('a[href^="/tournament/"]')?.getAttribute('href') || '').match(/^\/tournament\/(\d+)$/)?.[1];
    if (!id || seen.has(id)) continue;
    // "Ongoing, 27 Dec, 9Pickle Setia Alam": drop the status (bold) and the date, the rest is the venue
    const line = c.querySelector('.sx-b14')?.cloneNode(true); line?.querySelector('b')?.remove();
    const venue = (line?.textContent || '').replace(/\s+/g, ' ').replace(/^[\s,]+/, '').split(',').slice(1).join(',').trim();
    seen.set(id, { id, name: tx(c, '.sx-t'), a: c.dataset.from, b: c.dataset.to, venue, prize: tx(c, '.sx-prize').replace(/^Prize\s*/i, '') });
  }
  return [...seen.values()];
}
