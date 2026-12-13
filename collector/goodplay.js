// Runs on a venue's public GoodPlay booking page (book.goodplay.my/book/<slug>?date=YYYY-MM-DD).
// Each court is a heading (C1, C2, ...) followed by one checkbox per hourly slot; a disabled checkbox is a taken slot.
() => {
  const out = []; let heading = '';
  const seen = new Map();
  for (const el of document.querySelectorAll('h1,h2,h3,h4,input[type=checkbox][name^="slots"]')) {
    if (el.tagName !== 'INPUT') { heading = el.innerText.trim(); continue; }
    const id = el.name.match(/\d+/)[0];
    if (!seen.has(id)) { const g = { name: heading, slots: [] }; seen.set(id, g); out.push(g); }
    const price = (el.closest('label') || el.parentElement)?.innerText.match(/RM\s?([\d.]+)\s*\/\s*hr/);
    seen.get(id).slots.push([el.value, !el.disabled, price ? +price[1] : null]);
  }
  return { date: document.querySelector('input[type=date]')?.value, courts: out };
}
