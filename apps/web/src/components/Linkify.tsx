import { Fragment } from 'react';
import { Link } from 'react-router-dom';

const URL_RE = /(https?:\/\/[^\s<>"]+)/g;
const TRAILING = /[.,;:!?)\]]+$/;

/**
 * Plain text with http(s) URLs turned into links. Only http/https is linked (never javascript:
 * or data:), links to this app stay in the app, others open in a new tab without an opener.
 */
export function Linkify({ text }: { text: string }) {
  const parts = text.split(URL_RE);
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) return <Fragment key={i}>{part}</Fragment>;
        const tail = part.match(TRAILING)?.[0] ?? '';
        const href = tail ? part.slice(0, -tail.length) : part;
        let url: URL | null = null;
        try {
          url = new URL(href);
        } catch {
          return <Fragment key={i}>{part}</Fragment>;
        }
        const link =
          url.origin === window.location.origin ? (
            <Link
              to={`${url.pathname}${url.search}${url.hash}`}
              style={{ textDecoration: 'underline' }}
            >
              {href}
            </Link>
          ) : (
            <a
              href={url.href}
              target="_blank"
              rel="noopener noreferrer"
              style={{ textDecoration: 'underline' }}
            >
              {href}
            </a>
          );
        return (
          <Fragment key={i}>
            {link}
            {tail}
          </Fragment>
        );
      })}
    </>
  );
}
