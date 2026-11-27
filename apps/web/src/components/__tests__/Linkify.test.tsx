import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Linkify } from '../Linkify';

const show = (text: string) =>
  render(
    <MemoryRouter>
      <p>
        <Linkify text={text} />
      </p>
    </MemoryRouter>,
  );

describe('Linkify', () => {
  it('links http(s) URLs, keeps trailing punctuation outside, opens other sites without an opener', () => {
    show('Notes: https://example.org/a?b=1. Thanks');
    const a = screen.getByRole('link');
    expect(a).toHaveAttribute('href', 'https://example.org/a?b=1');
    expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    expect(a.parentElement).toHaveTextContent('Notes: https://example.org/a?b=1. Thanks');
  });

  it('links to this app stay in the app', () => {
    show(`Replay: ${window.location.origin}/meetings/abc/recap`);
    const a = screen.getByRole('link');
    expect(a).toHaveAttribute('href', '/meetings/abc/recap');
    expect(a).not.toHaveAttribute('target');
  });

  it('never links javascript: or data: text', () => {
    show('javascript:alert(1) data:text/html,hi');
    expect(screen.queryByRole('link')).toBeNull();
  });
});
