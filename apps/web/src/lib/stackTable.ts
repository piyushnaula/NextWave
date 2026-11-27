/**
 * Ref for a `<table className="tbl-stack">`: copies each column header onto its cells as
 * `data-label`, so on phones (nw.css, .tbl-stack) every row becomes a small card of
 * "Header ··· value" lines instead of a table that scrolls sideways.
 *
 * A header with `data-nolabel` (or no text) gives its cells no label: they show full width
 * (titles, action buttons, the attendance squares). Rows added later (load more, live updates)
 * are labelled too. Module-level so React calls it once per table, not on every render.
 */
export function stackTable(table: HTMLTableElement | null) {
  if (!table) return;
  const apply = () => {
    const heads = [...table.querySelectorAll('thead th')].map((th) => (th.hasAttribute('data-nolabel') ? '' : (th.textContent ?? '').trim()));
    table.querySelectorAll('tbody tr').forEach((tr) => {
      [...tr.children].forEach((td, i) => {
        const label = heads[i];
        if (label) td.setAttribute('data-label', label);
        else td.removeAttribute('data-label');
      });
    });
  };
  apply();
  // childList only: setting attributes does not trigger it again.
  new MutationObserver(apply).observe(table, { childList: true, subtree: true });
}
