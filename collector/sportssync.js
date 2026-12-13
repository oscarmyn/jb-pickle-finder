// Runs on sportssync.asia/tournament/index and reads the tournament cards shown there.
async () => {
  for (let i = 0; i < 20 && !document.querySelector('a[href^="/tournament/"]'); i++) await new Promise(r => setTimeout(r, 500));
  const as = [...document.querySelectorAll('a[href^="/tournament/"]')].filter(a => /^\/tournament\/\d+$/.test(a.getAttribute('href')));
  const seen = new Map();
  for (const a of as) {
    const id = a.getAttribute('href').split('/').pop(); let c = a;
    for (let i = 0; i < 6 && c && !/Prize Pool/.test(c.innerText); i++) c = c.parentElement;
    if (!c) continue;
    const t = c.innerText.split('\n').map(s => s.trim()).filter(s => s && !/^(Save|View Details|Prize Pool:?|WORLD CLASS|UPCOMING|ONGOING|COMPLETED)$/i.test(s));
    if (!seen.has(id) || t.length < seen.get(id).length) seen.set(id, t);
  }
  return [...seen].map(([id, t]) => ({ id, lines: t }));
}
