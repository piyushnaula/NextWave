import type { Badges, MeResponse, Role } from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { roleHome, useAuth, useMe } from '../app/auth';
import { WaveMark } from '../components/Logo';
import { useOverlay } from '../components/overlay';
import { api } from '../lib/api';
import { getSocket } from '../lib/socket';
import { DRAWER_QUERY, useMediaQuery } from '../lib/useMediaQuery';
import { useChatEngineLifecycle } from '../features/chat/chatApi';

type BadgeKey = keyof Badges;
interface NavItem {
  label: string;
  to: string;
  badge?: BadgeKey;
  /** extra path prefixes (string) or exact patterns (RegExp, wins over prefixes) that keep this item active */
  match?: (string | RegExp)[];
}

/** Sidebar items per role, in the exact order of the designs (ui-screens §cross-screen findings). */
export const NAV: Record<Role, NavItem[]> = {
  STUDENT: [
    { label: 'Home', to: '/home' },
    { label: 'Chat', to: '/chat', badge: 'chatUnread' },
    { label: 'Announcements', to: '/announcements', badge: 'announcementsToAct' },
    { label: 'My attendance', to: '/attendance/me' },
    { label: 'Meetings', to: '/meetings' },
    { label: 'Notifications', to: '/notifications' },
    { label: 'Settings', to: '/settings' },
  ],
  FACULTY: [
    { label: 'Home', to: '/faculty' },
    { label: 'Take attendance', to: '/faculty/attendance/new', match: ['/faculty/attendance/new'] },
    { label: 'Sessions', to: '/faculty/sessions', match: ['/faculty/attendance/'] },
    // A session's review screen belongs to Review, not to the Sessions prefix above.
    { label: 'Review', to: '/faculty/review', badge: 'review', match: [/^\/faculty\/attendance\/[^/]+\/review$/] },
    { label: 'Appeals', to: '/faculty/appeals', badge: 'appeals' },
    { label: 'My sections', to: '/faculty/sections' },
    { label: 'Announce', to: '/announcements/new', match: ['/announcements'] },
    { label: 'Meetings', to: '/faculty/meetings' },
    { label: 'Chat', to: '/chat' },
    { label: 'Reports', to: '/reports' },
    { label: 'Settings', to: '/faculty/settings' },
  ],
  HEAD: [],
  ADMIN: [
    { label: 'Console', to: '/admin', badge: 'pendingApprovals' },
    { label: 'Users', to: '/admin/users' },
    { label: 'Org structure', to: '/admin/org' },
    { label: 'Roster import', to: '/admin/roster' },
    { label: 'Moderation', to: '/admin/moderation', badge: 'openReports' },
    { label: 'Audit log', to: '/admin/audit' },
    { label: 'Policies', to: '/admin/policies' },
    { label: 'System', to: '/admin/system' },
    { label: 'Reports', to: '/reports' },
    { label: 'Announce', to: '/announcements/new', match: ['/announcements'] },
  ],
};
// Head uses the faculty sidebar; Reports carries the below-limit count.
NAV.HEAD = NAV.FACULTY.map((i) => (i.to === '/reports' ? { ...i, badge: 'belowLimit' as const } : i));

export function rosterLine(me: MeResponse): string {
  const role = me.role.toLowerCase();
  if (me.role === 'STUDENT' && me.section) return `${role} · ${me.section.label}`;
  if (me.role === 'HEAD' && me.headOf[0]) return `${role} · ${me.headOf[0].name}`;
  if (me.role === 'ADMIN') return role;
  return `${role} · ${me.department ?? 'GEHU'}`;
}

export function useBadges() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['badges'], queryFn: () => api<Badges>('/me/badges'), refetchInterval: 60_000, staleTime: 10_000 });
  useEffect(() => {
    const s = getSocket();
    const onUpdate = () => void qc.invalidateQueries({ queryKey: ['badges'] });
    s.on(Ev.badgesUpdate, onUpdate);
    s.on(Ev.notificationNew, onUpdate);
    s.on(Ev.chatNew, onUpdate);
    s.on(Ev.announcementNew, onUpdate);
    return () => {
      s.off(Ev.badgesUpdate, onUpdate);
      s.off(Ev.notificationNew, onUpdate);
      s.off(Ev.chatNew, onUpdate);
      s.off(Ev.announcementNew, onUpdate);
    };
  }, [qc]);
  return q.data;
}

/** How specifically `item` matches `path` (0 = not active): exact > pattern > longest prefix. */
export function matchScore(item: NavItem, path: string): number {
  if (path === item.to) return Number.MAX_SAFE_INTEGER;
  let best = 0;
  const home = ['/home', '/faculty', '/admin'];
  if (!home.includes(item.to) && path.startsWith(`${item.to}/`)) best = item.to.length;
  for (const m of item.match ?? []) {
    if (typeof m === 'string') {
      if (path.startsWith(m)) best = Math.max(best, m.length);
    } else if (m.test(path)) best = Math.max(best, 10_000);
  }
  return best;
}

/**
 * The left navigation. Desktop (≥ 820px): always visible, sticky beside the content.
 * Phones and portrait tablets: a slide-in drawer opened from the top bar (see AppShell).
 */
export function Sidebar({ badges, drawer = false, open = false, onClose }: { badges?: Badges; drawer?: boolean; open?: boolean; onClose?: () => void }) {
  const me = useMe();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const { toast } = useOverlay();
  const { pathname } = useLocation();
  const items = NAV[me.role];
  const ref = useRef<HTMLElement>(null);
  // A closed drawer is off-screen: keep it out of the tab order and away from screen readers.
  useEffect(() => {
    ref.current?.toggleAttribute('inert', drawer && !open);
  }, [drawer, open]);
  // Pick the single most specific active item so nested routes highlight one entry.
  const active = items
    .map((i) => ({ to: i.to, score: matchScore(i, pathname) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)[0]?.to;

  return (
    <aside ref={ref} id="app-side" aria-label="Main navigation" className={`app-side${open ? ' open' : ''}`}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Link
          to={roleHome(me.role)}
          className="mono"
          style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 8px 18px', textDecoration: 'none', fontSize: '0.875rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.18em' }}
        >
          <WaveMark size={30} />
          NextWave
        </Link>
        {drawer && (
          <button type="button" className="btn btn-g btn-sm app-side-close" onClick={onClose} aria-label="Close menu" style={{ marginBottom: 14 }}>
            ✕
          </button>
        )}
      </div>
      <nav className="app-side-nav">
        {items.map((item) => {
          const count = item.badge ? badges?.[item.badge] : undefined;
          return (
            <NavLink key={item.to} to={item.to} end className={`nav${active === item.to ? ' on' : ''}`} aria-current={active === item.to ? 'page' : undefined}>
              {item.label}
              {!!count && <span className="count">{count > 99 ? '99+' : count}</span>}
            </NavLink>
          );
        })}
      </nav>
      <div className="app-side-me">
        <div style={{ fontSize: '0.875rem', fontWeight: 600 }}>{me.name}</div>
        <div className="mono muted" style={{ fontSize: 'var(--fs-xs)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={me.email}>
          {me.email}
        </div>
        <div className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
          {rosterLine(me)}
        </div>
        <button
          type="button"
          className="mono"
          onClick={async () => {
            try {
              await logout();
              navigate('/login');
            } catch (err) {
              // Still signed in on this browser: showing the sign-in page would be a lie.
              toast((err as Error).message, 'bad');
            }
          }}
          style={{ display: 'inline-block', marginTop: 8, fontSize: 'var(--fs-xs)', fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 4, background: 'none', border: 0, padding: 0, cursor: 'pointer' }}
        >
          Sign out
        </button>
      </div>
    </aside>
  );
}

// 1440: wide enough that pages fill a 1920px screen beside the sidebar, still a readable line length.
// `padding` is the desktop padding; tablets and phones use tighter values (nw.css, .app-main).
export function AppShell({ children, maxWidth = 1440, padding = '40px 32px' }: { children?: ReactNode; maxWidth?: number | 'none'; padding?: string }) {
  const me = useMe();
  // Chat runs app-wide: delivery receipts and the outbox flush work on every page, not just /chat.
  useChatEngineLifecycle(me.id);
  const badges = useBadges();
  const drawer = useMediaQuery(DRAWER_QUERY);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  const close = useCallback(() => setMenuOpen(false), []);

  // Navigating, or growing past the drawer breakpoint, closes the drawer.
  useEffect(() => close(), [pathname, close]);
  useEffect(() => {
    if (!drawer) close();
  }, [drawer, close]);
  // While open: no page scroll behind it, Esc closes, focus moves in and comes back to the button.
  useEffect(() => {
    if (!menuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    // The open drawer is already in the DOM and visible here (visibility switches without delay).
    document.querySelector<HTMLElement>('#app-side .nav')?.focus();
    const button = menuButton.current;
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
      button?.focus();
    };
  }, [menuOpen, close]);

  // One number on the Menu button: everything the role's menu items are counting.
  const pending = NAV[me.role].reduce((n, i) => n + (i.badge ? (badges?.[i.badge] ?? 0) : 0), 0);

  return (
    <div className="app-root" style={{ ['--main-pad' as string]: padding }}>
      {/* Logo left, Menu right (the drawer slides in from the right, next to the button). */}
      <header className="app-topbar">
        <Link
          to={roleHome(me.role)}
          className="mono"
          style={{ display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'none', fontSize: 'var(--fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.18em' }}
        >
          <WaveMark size={24} />
          NextWave
        </Link>
        <button
          ref={menuButton}
          type="button"
          className="btn btn-g btn-sm"
          style={{ marginLeft: 'auto' }}
          aria-label={pending ? `Open menu, ${pending} new` : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="app-side"
          onClick={() => setMenuOpen(true)}
        >
          {pending > 0 && <span className="count">{pending > 99 ? '99+' : pending}</span>}
          Menu
          <span aria-hidden="true" style={{ fontSize: '1rem', lineHeight: 1 }}>
            ☰
          </span>
        </button>
      </header>
      {drawer && menuOpen && <div className="app-scrim" onClick={close} aria-hidden="true" />}
      <Sidebar badges={badges} drawer={drawer} open={menuOpen} onClose={close} />
      <main className="app-main">
        <div style={{ maxWidth, margin: '0 auto' }}>{children ?? <Outlet />}</div>
      </main>
    </div>
  );
}
