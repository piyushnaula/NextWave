import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { OtpInput } from '../ui';

function Harness({ onValue }: { onValue: (v: string) => void }) {
  const [v, setV] = useState('');
  return (
    <OtpInput
      value={v}
      onChange={(x) => {
        setV(x);
        onValue(x);
      }}
    />
  );
}

describe('OtpInput', () => {
  it('keeps every digit when typed quickly into the first box', async () => {
    const values: string[] = [];
    render(<Harness onValue={(v) => values.push(v)} />);
    await userEvent.type(screen.getByLabelText('Digit 1'), '805563');
    expect(values.at(-1)).toBe('805563');
    expect((screen.getByLabelText('Digit 6') as HTMLInputElement).value).toBe('3');
  });

  it('accepts a pasted code', async () => {
    const values: string[] = [];
    render(<Harness onValue={(v) => values.push(v)} />);
    screen.getByLabelText('Digit 1').focus();
    await userEvent.paste('12 34 56');
    expect(values.at(-1)).toBe('123456');
  });

  it('backspace on an empty box clears the previous one', async () => {
    const values: string[] = [];
    render(<Harness onValue={(v) => values.push(v)} />);
    await userEvent.type(screen.getByLabelText('Digit 1'), '12');
    await userEvent.keyboard('{Backspace}');
    expect(values.at(-1)).toBe('1');
  });
});
