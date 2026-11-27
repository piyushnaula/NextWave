import { stackTable } from '../stackTable';

function table(html: string) {
  const t = document.createElement('table');
  t.innerHTML = html;
  document.body.appendChild(t);
  return t;
}

describe('stackTable', () => {
  it('copies headers onto cells; data-nolabel and empty headers leave cells unlabelled', () => {
    const t = table(`
      <thead><tr><th data-nolabel>Section</th><th>Students</th><th>Avg</th><th></th></tr></thead>
      <tbody><tr><td>2023 · A</td><td>57</td><td>92%</td><td><button>Open</button></td></tr></tbody>`);
    stackTable(t);
    const cells = [...t.querySelectorAll('tbody td')];
    expect(cells.map((c) => c.getAttribute('data-label'))).toEqual([null, 'Students', 'Avg', null]);
  });

  it('labels rows added later (load more)', async () => {
    const t = table(`<thead><tr><th>When</th><th>Status</th></tr></thead><tbody></tbody>`);
    stackTable(t);
    t.querySelector('tbody')!.insertAdjacentHTML('beforeend', '<tr><td>Thu</td><td>final</td></tr>');
    await new Promise((r) => setTimeout(r, 0)); // MutationObserver callbacks run as microtasks
    expect([...t.querySelectorAll('tbody td')].map((c) => c.getAttribute('data-label'))).toEqual(['When', 'Status']);
  });

  it('ignores a null ref (unmount)', () => {
    expect(() => stackTable(null)).not.toThrow();
  });
});
