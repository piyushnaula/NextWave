import { act, render, screen } from '@testing-library/react';
import { Dialog } from '../overlay';

function Host({ n }: { n: number }) {
  // A new inline onClose on every render, like the meeting room (it re-renders each second).
  return (
    <Dialog open onClose={() => undefined} title={`Tick ${n}`}>
      <input type="checkbox" aria-label="first" />
      <select aria-label="Answer in">
        <option>60 s</option>
        <option>90 s</option>
      </select>
    </Dialog>
  );
}

describe('Dialog', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps focus on the control in use when the parent re-renders with a new onClose', () => {
    const { rerender } = render(<Host n={0} />);
    act(() => vi.runAllTimers()); // initial focus goes to the first control
    expect(screen.getByLabelText('first')).toHaveFocus();

    const select = screen.getByLabelText('Answer in');
    select.focus();
    for (let n = 1; n <= 3; n++) {
      rerender(<Host n={n} />);
      act(() => vi.runAllTimers());
    }
    // Losing focus here is what closed the native dropdown menu.
    expect(select).toHaveFocus();
  });

  it('still closes on Escape with the latest onClose', () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender } = render(
      <Dialog open onClose={first}>
        <button type="button">ok</button>
      </Dialog>,
    );
    rerender(
      <Dialog open onClose={latest}>
        <button type="button">ok</button>
      </Dialog>,
    );
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(latest).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});
