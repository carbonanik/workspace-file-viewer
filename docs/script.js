// Interactive preview tabs inside the hero mockup
const tabs = document.querySelectorAll('.editor-tab');
const panels = document.querySelectorAll('.mock-panel');

tabs.forEach(tab => {
  tab.addEventListener('click', () => {
    const targetId = tab.getAttribute('aria-controls');
    tabs.forEach(t => {
      const active = t === tab;
      t.classList.toggle('is-active', active);
      t.setAttribute('aria-selected', String(active));
    });
    panels.forEach(panel => {
      const show = panel.id === targetId;
      panel.classList.toggle('is-active', show);
      panel.hidden = !show;
    });
  });
});

// Format category filters
const filterBtns = document.querySelectorAll('.filter-btn');
const formatCards = document.querySelectorAll('.format-card');

filterBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    const filter = btn.dataset.filter;
    filterBtns.forEach(b => b.classList.toggle('is-active', b === btn));
    formatCards.forEach(card => {
      const show = filter === 'all' || card.dataset.category === filter;
      card.classList.toggle('is-hidden', !show);
    });
  });
});

// Copy-to-clipboard buttons
document.querySelectorAll('[data-copy-target]').forEach(btn => {
  btn.addEventListener('click', async () => {
    const el = document.getElementById(btn.dataset.copyTarget);
    if (!el) return;
    const original = btn.textContent;
    try {
      await navigator.clipboard.writeText(el.textContent.trim());
      btn.textContent = 'Copied!';
    } catch {
      btn.textContent = 'Select & copy';
    }
    setTimeout(() => {
      btn.textContent = original;
    }, 1500);
  });
});
