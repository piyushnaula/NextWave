import { fireEvent, render, screen } from '@testing-library/react';
import { Dialog } from '../../../components/overlay';

/** Review L16: the one-time temporary password dialog must close only through its buttons. */
function setup(dismissible: boolean | undefined) {
  const onClose = vi.fn();
  render(
    <Dialog open onClose={onClose} title="New temporary password" dismissible={dismissible}>
      <button type="button" onClick={onClose}>
        Done
      </button>
    </Dialog>,
  );
  const backdrop = screen.getByRole('dialog').parentElement!;
  return { onClose, backdrop };
}
const pressEscape = () => fireEvent.keyDown(document, { key: 'Escape' });

describe('Dialog dismissible', () => {
  it('by default closes on Escape and on a click on the backdrop', () => {
    const { onClose, backdrop } = setup(undefined);
    pressEscape();
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('dismissible={false}: Escape and the backdrop do nothing, the button still closes', () => {
    const { onClose, backdrop } = setup(false);
    pressEscape();
    fireEvent.mouseDown(backdrop);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a click inside the dialog never counts as a backdrop click', () => {
    const { onClose } = setup(true);
    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
  });
});
