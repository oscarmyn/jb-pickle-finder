// Runs inside a reclub.co page. Reads public Reclub competition pages (/c/<id>).
// Reclub has no public list of upcoming competitions, so ids come from: the ones already known (opts.ids),
// links in game descriptions, links added to competitions.txt, and Reclub's sitemap (competitions starting in the next day or two).
async (opts) => {
  const unflat = arr => { const c = new Map(); const S = ['Reactive','ShallowReactive','Ref','ShallowRef','EmptyRef','Set','Map'];
    const h = i => { if (i === -1) return undefined; if (c.has(i)) return c.get(i); const v = arr[i];
      if (v === null || typeof v !== 'object') { c.set(i, v); return v; }
      if (Array.isArray(v)) { if (typeof v[0] === 'string' && (S.includes(v[0]) || v[0] === 'Date')) { const r = v[0] === 'Date' ? v[1] : h(v[1]); c.set(i, r); return r; }
        const o = []; c.set(i, o); for (const x of v) o.push(h(x)); return o; }
      const o = {}; c.set(i, o); for (const k in v) o[k] = h(v[k]); return o; };
    return h(0); };
  const J = async p => { for (let t = 0; t < 3; t++) { try { const r = await fetch(p + '/_payload.json', { cache: 'no-store' }); if (r.status === 404) return null; if (r.ok) return unflat(await r.json()).data; } catch (e) {} await new Promise(r => setTimeout(r, 1500 * (t + 1))); } return null; };
  const pool = async (items, n, fn) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; try { await fn(x); } catch (e) {} } })); };
  const ids = new Set(opts.ids || []);
  try { const t = await (await fetch('/__sitemap__/en-US.xml', { cache: 'no-store' })).text(); for (const m of t.matchAll(/reclub\.co\/c\/([0-9a-f-]{36})/g)) ids.add(m[1]); } catch (e) {}
  const out = [], gone = [];
  await pool([...ids], 5, async id => {
    const c = (await J('/c/' + id))?.['competition-' + id]?.competition;
    if (!c) { gone.push(id); return; }
    const loc = c.venue?.location;
    const end = c.endDatetime || c.startDatetime;
    if (c.sportId !== 36 || loc?.country !== 'MY' || c.privacy !== 1 || c.status < 0 || end < opts.now - 6 * 3600) { gone.push(id); return; }
    const notes = String(c.notes || '');
    const prize = (notes.match(/(champion|1st place|winner|🥇)[^\n]{0,30}?RM\s?[\d,]+/i) || [''])[0].match(/RM\s?[\d,]+/i)?.[0].replace(/\s/g, '') || null;
    out.push({ id, n: c.name, s: c.startDatetime, e: c.endDatetime, rs: c.registrationStart, rd: c.registrationDeadline,
      f: c.feeAmount, eb: c.feeEarlyBirdAmount || null, ebd: c.registrationEarlyBirdDeadline, cu: c.feeCurrency,
      max: c.participantMaxCount, ps: [c.participantMinSize, c.participantMaxSize], g: c.gender, prize,
      v: c.venue?.name || '', addr: loc?.address || '', loc: loc?.locality || '', lat: loc?.latitude, lng: loc?.longitude,
      host: (c.references || []).map(x => x.groupName).filter(Boolean)[0] || '' });
  });
  return { comps: out, gone, checked: ids.size };
}
