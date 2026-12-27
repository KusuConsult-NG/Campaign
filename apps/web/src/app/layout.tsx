"use client";
import './globals.css';
import { OfficerPhone } from '@/components/OfficerPhone';
import React, { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  BarChart3,
  MessageSquareText,
  MessageCircle,
  Users,
  BookOpen,
  Settings,
  LogOut,
  Calendar,
  PhoneCall,
  PhoneOutgoing,
  ChevronRight,
  ChevronDown,
  Bell,
  Menu,
  X,
  GitFork,
  Sun,
  Moon,
  Landmark,
  Briefcase,
  ClipboardList,
  ClipboardCheck,
  Bot,
  Activity,
  Radio
} from 'lucide-react';
import { io } from 'socket.io-client';

import { API_URL, clearSession, refreshSession } from '@/lib/api';
import { ToastProvider } from '@/components/ui/Toast';
import { SCREENS, canView, isLiaisonSession, storedRole, type Role } from '@/lib/roles';
import { lagosTime } from '@/lib/lagos-time';

/**
 * Routes reachable without a session.
 */
const PUBLIC_ROUTES = [
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/setup-account',
  '/selfie',
  // '/pay' was here until the payment layer was subtracted. The page is gone
  // and nothing serves that path, so listing it only invited someone to
  // assume a public payment route still exists.
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [user, setUser] = useState<{ id?: string; fullName?: string; email?: string; role?: string; organizationName?: string; isPlatformAdmin?: boolean; logoUrl?: string } | null>(null);
  // Read from the stored session, not from `user.role` alone, so an older
  // session with no role recorded falls back to showing everything rather than
  // hiding the dashboard from somebody entitled to it.
  const role: Role | undefined = (user?.role as Role | undefined) ?? storedRole();
  const [signedIn, setSignedIn] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const didRedirect = useRef(false);

  const unreadCount = notifications.filter(n => !n.read).length;

  useEffect(() => {
    const savedTheme = localStorage.getItem('ace_theme') as 'light' | 'dark' | null;
    if (savedTheme) {
      setTheme(savedTheme);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      setTheme('dark');
    }
  }, []);

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    localStorage.setItem('ace_theme', nextTheme);
  };

  useEffect(() => {
    const token = localStorage.getItem('ace_token');
    if (!token) return;

    // Connect to the '/events' NAMESPACE, where AgentConsoleGateway actually lives.
    // This used to call io(API_URL), landing on the default '/' namespace — which has
    // no gateway at all — and then listen for 'new_message' / 'new_call', names the
    // server never emits (it emits 'new_message_received' and 'call_status_updated').
    // The bell icon could therefore never show a single notification.
    const socket = io(`${API_URL}/events`, {
      auth: { token },
      transports: ['websocket', 'polling'],
    });

    const push = (type: string, text: string) => {
      setNotifications(prev => [
        { type, text, timestamp: new Date().toISOString(), read: false },
        ...prev,
      ].slice(0, 20));
    };

    socket.on('new_message_received', (data: any) =>
      push('message', data?.message?.content ? `New message: ${String(data.message.content).slice(0, 60)}` : 'New message received'));
    socket.on('call_status_updated', (data: any) =>
      push('call', `Call ${data?.status ?? 'updated'}`));
    socket.on('conversation_takeover_updated', () =>
      push('handoff', 'A conversation was handed to an agent'));
    socket.on('new_ticket', (data: any) =>
      push('ticket', data?.subject ? `New ticket: ${data.subject}` : 'New support ticket'));
    socket.on('new_lead', () => push('lead', 'New lead captured'));
    socket.on('unauthorized', () => socket.disconnect());

    return () => {
      socket.disconnect();
      // The next person to sign in here must not read this officer's messages.
      setNotifications([]);
    };
    // On sign-in, not on mount: this layout is mounted by the sign-in page and
    // not remounted after it, so an empty list left the bell without a socket.
  }, [signedIn, user?.id]);

  useEffect(() => {
    setMounted(true);
  }, []);

  /**
   * Re-read the stored identity on every navigation.
   *
   * This ran once on mount with an empty dependency array. The layout is not
   * remounted by client-side navigation, so after signing in — which writes
   * `ace_user` and then router.push('/') — the effect never ran again and the
   * sidebar kept showing the "My Organization" / "Administrator" placeholders until
   * the user happened to do a full page reload. Verified in the browser: the header
   * greeted "Browser QA Clinic" while the sidebar still said "My Organization".
   *
   * Also listens for `storage` so signing out in one tab updates the others.
   */
  useEffect(() => {
    const readUser = () => {
      setSignedIn(!!localStorage.getItem('ace_token'));
      try {
        const stored = localStorage.getItem('ace_user');
        setUser(stored ? JSON.parse(stored) : null);
      } catch {
        setUser(null);
      }
    };

    readUser();
    window.addEventListener('storage', readUser);
    return () => window.removeEventListener('storage', readUser);
  }, [pathname]);

  useEffect(() => {
    const checkAuth = async () => {
      const token = localStorage.getItem('ace_token');
      const refreshToken = localStorage.getItem('ace_refresh_token');
      const isPublic = PUBLIC_ROUTES.some(r => pathname === r || pathname.startsWith(r + '/'));

      if (!token && !isPublic) {
        if (refreshToken) {
          const refreshed = await refreshSession();
          if (refreshed) return;
        }
        if (!didRedirect.current) {
          didRedirect.current = true;
          router.replace('/login');
        }
      } else if (token && pathname === '/login') {
        router.replace('/');
      } else if (token && pathname === '/' && isLiaisonSession()) {
        // Their work is the cases referred to them; the State's dashboard is refused to them.
        router.replace('/cases');
      }
    };

    checkAuth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const handleLogout = async () => {
    // Tell the server first so the token is actually revoked. Clearing localStorage
    // alone left the access AND refresh tokens valid for their full lifetime — a
    // token copied from a shared machine kept working after "signing out".
    const token = localStorage.getItem('ace_token');
    if (token) {
      try {
        await fetch(`${API_URL}/api/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Network failure must not trap the user in a signed-in UI.
      }
    }
    clearSession();
    router.replace('/login');
  };

  const isAuthPage = PUBLIC_ROUTES.some(r => pathname === r || pathname?.startsWith(r + '/'));

  const initials = user?.fullName
    ? user.fullName.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()
    : 'AD';

  return (
    <html lang="en" className={theme}>
      <head>
        <title>Campaign Operations</title>
        <meta name="color-scheme" content="light dark" />
        <meta name="description" content="Multilingual outbound campaign outreach, contact lists, call review, and voice operations." />
      </head>
      <body className={`min-h-screen flex flex-col antialiased transition-colors duration-200 ${
        theme === 'dark' ? 'bg-surface-canvas text-slate-100' : 'bg-[#faf9f6] text-[#111816]'
      }`} style={{ fontFamily: "'Inter', sans-serif" }}>
        <ToastProvider>
        {!mounted ? (
          <div className="flex min-h-screen items-center justify-center">
            <div className="flex flex-col items-center gap-4">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center bg-brand-600 text-white">
                <Radio className="w-5 h-5" />
              </div>
              <div className="w-6 h-6 rounded-full border-2 border-brand-600 dark:border-brand-400 border-t-transparent animate-spin" />
            </div>
          </div>
        ) : isAuthPage ? (
          <div className="w-full min-h-screen flex flex-col">
            {children}
          </div>
        ) : (
          <div className="flex h-screen overflow-hidden relative">
            <OfficerPhone />

            {/* Sidebar Mobile Overlay */}
            {sidebarOpen && (
              <div 
                className="fixed inset-0 bg-black/50 z-40 md:hidden" 
                onClick={() => setSidebarOpen(false)} 
              />
            )}

            {/* Sidebar */}
            <aside className={`fixed md:relative z-50 w-64 h-full flex-shrink-0 flex flex-col justify-between transition-transform duration-200 ${
              theme === 'dark' 
                ? 'bg-surface-card border-r border-surface-border' 
                : 'bg-white border-r border-[#e2dfd7]'
            } ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'} md:translate-x-0`}>
              <button aria-label="Close" 
                className="md:hidden absolute top-4 right-4 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white z-50 p-1"
                onClick={() => setSidebarOpen(false)}
              >
                <X className="w-5 h-5" />
              </button>

              {/* Top section */}
              <div className="flex flex-col h-full">
                {/* Brand Header */}
                <div className={`flex items-center gap-3 px-5 py-4 border-b ${theme === 'dark' ? 'border-surface-border' : 'border-[#e2dfd7]'}`}>
                  <div className="w-9 h-9 rounded-lg flex items-center justify-center bg-brand-600 text-white shrink-0">
                    {user?.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={user.logoUrl} alt="" className="w-5 h-5 object-contain" />
                    ) : (
                      <Radio className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h1 className={`font-semibold text-sm tracking-tight leading-tight truncate ${theme === 'dark' ? 'text-white' : 'text-[#111816]'}`}>{user?.organizationName || 'Campaign Ops'}</h1>
                    <p className="text-[11px] font-medium text-brand-700 dark:text-brand-300 truncate">Outreach Command</p>
                  </div>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300 font-semibold tracking-wide shrink-0 border border-brand-200 dark:border-brand-500/25">LIVE</span>
                </div>

                {/* Focused Campaign Navigation */}
                <nav aria-label="Primary navigation" className="flex-1 px-3 py-3 space-y-0.5 overflow-y-auto">
                  {(() => {
                    const link = (href: string, icon: React.ReactNode, label: string) =>
                      canView(href, role) ? (
                        <SidebarLink key={href} href={href} icon={icon} label={label} pathname={pathname} theme={theme} onClick={() => setSidebarOpen(false)} />
                      ) : null;
                    const section = (title: string, links: React.ReactNode[]) =>
                      links.some(Boolean) ? (
                        <React.Fragment key={title}>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-3 pt-4 pb-1 first:pt-1">{title}</p>
                          {links}
                        </React.Fragment>
                      ) : null;

                    const secondaryLinks = [
                      link('/conversations', <MessageCircle className="w-4 h-4" />, 'Conversations'),
                      link('/broadcasts', <MessageSquareText className="w-4 h-4" />, 'WhatsApp Broadcasts'),
                      link('/agent-console', <MessageSquareText className="w-4 h-4" />, 'Desk Console'),
                      link('/cases', <ClipboardList className="w-4 h-4" />, 'Cases'),
                      link('/scheduling', <Calendar className="w-4 h-4" />, 'Appointments'),
                      link('/services', <Briefcase className="w-4 h-4" />, 'Services & Locations'),
                      link('/budget', <Landmark className="w-4 h-4" />, 'Budget & Projects'),
                      link('/workflows', <GitFork className="w-4 h-4" />, 'Workflows'),
                      link('/agent-provisioning', <Bot className="w-4 h-4" />, 'Voice Setup'),
                    ];

                    const primaryHasLinks = [
                      '/', '/outreach', '/crm', '/knowledge',
                      '/call-review', '/callbacks', '/telephony', '/analytics',
                      '/settings', '/system-health',
                    ].some((href) => canView(href, role));

                    return (
                      <>
                        {section('Campaign', [
                          link('/', <LayoutDashboard className="w-4 h-4" />, 'Overview'),
                          link('/outreach', <PhoneOutgoing className="w-4 h-4" />, 'Outbound Calls'),
                          link('/crm', <Users className="w-4 h-4" />, 'Contacts'),
                          link('/knowledge', <BookOpen className="w-4 h-4" />, 'Knowledge Base'),
                        ])}

                        {section('Voice & QA', [
                          link('/call-review', <ClipboardCheck className="w-4 h-4" />, 'Call Review'),
                          link('/callbacks', <PhoneCall className="w-4 h-4" />, 'Callbacks'),
                          link('/telephony', <PhoneCall className="w-4 h-4" />, 'Phone Line'),
                          link('/analytics', <BarChart3 className="w-4 h-4" />, 'Analytics'),
                        ])}

                        {user?.isPlatformAdmin && (
                          <>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-3 pt-4 pb-1">Platform</p>
                            <SidebarLink href="/platform" icon={<Landmark className="w-4 h-4" />} label="Platform Console" pathname={pathname} theme={theme} onClick={() => setSidebarOpen(false)} />
                          </>
                        )}

                        {section('System', [
                          link('/settings', <Settings className="w-4 h-4" />, 'Settings'),
                          link('/system-health', <Activity className="w-4 h-4" />, 'System Health'),
                        ])}

                        {secondaryLinks.some(Boolean) && (
                          !isLiaisonSession() && primaryHasLinks ? (
                            <details className="mt-4 pt-3 border-t border-[#e2dfd7] dark:border-surface-border group">
                              <summary className="flex items-center justify-between px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 cursor-pointer list-none hover:text-slate-900 dark:hover:text-slate-200 select-none">
                                <span>More Tools</span>
                                <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
                              </summary>
                              <div className="mt-1 space-y-0.5">{secondaryLinks}</div>
                            </details>
                          ) : (
                            <div className="space-y-0.5">{secondaryLinks}</div>
                          )
                        )}
                      </>
                    );
                  })()}
                </nav>

                {/* User footer */}
                <div className={`px-4 py-3.5 border-t ${theme === 'dark' ? 'border-surface-border bg-surface-canvas/60' : 'border-[#e2dfd7] bg-[#faf9f6]'}`}>
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-brand-600 text-white font-semibold flex items-center justify-center text-xs flex-shrink-0">
                      {initials}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`text-xs font-semibold truncate ${theme === 'dark' ? 'text-slate-100' : 'text-[#111816]'}`}>{user?.fullName || 'Administrator'}</p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">{user?.email || ''}</p>
                    </div>
                    <button
                      onClick={handleLogout}
                      title="Sign out"
                      aria-label="Sign out"
                      className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors flex-shrink-0"
                    >
                      <LogOut className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </aside>

            {/* Main content */}
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
              {/* Top bar */}
              <header className={`h-14 flex-shrink-0 flex items-center justify-between px-6 border-b transition-colors duration-200 ${
                theme === 'dark' 
                  ? 'bg-surface-card border-surface-border' 
                  : 'bg-white border-[#e2dfd7]'
              } z-20`}>
                <div className="flex items-center gap-2 min-w-0 text-sm text-slate-500 dark:text-slate-400">
                  <button aria-label="Open menu" 
                    className="md:hidden mr-2 p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-surface-raised" 
                    onClick={() => setSidebarOpen(true)}
                  >
                    <Menu className="w-5 h-5" />
                  </button>
                  <span className="hidden sm:inline font-medium truncate max-w-[14rem] text-slate-500 dark:text-slate-400">{user?.organizationName || 'Campaign Ops'}</span>
                  <ChevronRight className="hidden sm:inline w-3.5 h-3.5 opacity-50" />
                  <span className={`font-semibold capitalize truncate ${theme === 'dark' ? 'text-white' : 'text-[#111816]'}`}>
                    {pathname === '/' ? 'Campaign Overview' : SCREENS[pathname]?.label ?? pathname.slice(1).replace(/-/g, ' ')}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    onClick={toggleTheme}
                    className={`px-2.5 py-1.5 rounded-lg border transition-colors flex items-center gap-1.5 text-xs font-medium ${
                      theme === 'dark'
                        ? 'bg-surface-raised border-surface-border text-slate-200 hover:border-surface-muted'
                        : 'bg-[#f6f5f1] border-[#e2dfd7] text-slate-700 hover:bg-[#eeece6]'
                    }`}
                    title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                  >
                    {theme === 'dark' ? (
                      <>
                        <Sun className="w-3.5 h-3.5 text-brand-300" />
                        <span className="hidden sm:inline">Light</span>
                      </>
                    ) : (
                      <>
                        <Moon className="w-3.5 h-3.5 text-brand-700" />
                        <span className="hidden sm:inline">Dark</span>
                      </>
                    )}
                  </button>

                  {/* Notifications Bell */}
                  <div className="relative">
                    <button
                      aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} new` : 'Notifications'}
                      aria-expanded={showNotifications}
                      className={`relative p-2 rounded-lg border transition-colors ${
                        theme === 'dark'
                          ? 'bg-surface-raised border-surface-border text-slate-300 hover:text-white'
                          : 'bg-[#f6f5f1] border-[#e2dfd7] text-slate-600 hover:text-slate-900'
                      }`}
                      onClick={() => setShowNotifications(!showNotifications)}
                    >
                      <Bell className="w-4 h-4" />
                      {unreadCount > 0 && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-brand-600 dark:bg-brand-400" />}
                    </button>
                    {showNotifications && (
                      <div className={`absolute right-0 mt-2 w-80 border rounded-xl shadow-lg z-50 ${
                        theme === 'dark' 
                          ? 'bg-surface-card border-surface-border text-slate-100' 
                          : 'bg-white border-[#e2dfd7] text-[#111816]'
                      }`}>
                        <div className="px-4 py-3 border-b border-[#e2dfd7] dark:border-surface-border flex justify-between items-center">
                          <span className="text-sm font-semibold">Activity</span>
                          <button onClick={() => setNotifications(prev => prev.map(n => ({...n, read: true})))} className="text-xs text-brand-700 dark:text-brand-300 hover:underline font-medium">Mark all read</button>
                        </div>
                        <div className="max-h-72 overflow-y-auto">
                          {notifications.length === 0 ? (
                            <div className="p-6 text-sm text-slate-500 dark:text-slate-400 text-center">No new activity</div>
                          ) : (
                            notifications.map((n, i) => (
                              <div key={i} className="px-4 py-3 border-b border-[#e2dfd7]/60 dark:border-surface-border/60 flex items-start gap-3">
                                <div className="w-2 h-2 mt-1.5 rounded-full bg-brand-600 dark:bg-brand-400 flex-shrink-0" style={{ opacity: n.read ? 0.25 : 1 }} />
                                <div>
                                  <div className="text-xs font-medium">{n.text}</div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">{lagosTime(n.timestamp)}</div>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="w-8 h-8 rounded-lg bg-brand-600 text-white font-semibold flex items-center justify-center text-xs">
                    {initials}
                  </div>
                </div>
              </header>

              <main className="flex-1 overflow-y-auto p-6 relative">
                {children}
              </main>
            </div>
          </div>
        )}
        </ToastProvider>
      </body>
    </html>
  );
}

function SidebarLink({ href, icon, label, pathname, theme, onClick }: { href: string; icon: React.ReactNode; label: string; pathname: string; theme: 'light' | 'dark'; onClick?: () => void }) {
  const isActive = pathname === href || (href !== '/' && pathname.startsWith(href));
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={isActive ? 'page' : undefined}
      className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-colors ${
        isActive
          ? theme === 'dark'
            ? 'bg-brand-500/15 text-brand-300 font-semibold'
            : 'bg-brand-50 text-brand-700 font-semibold'
          : theme === 'dark'
            ? 'text-slate-400 hover:text-slate-100 hover:bg-surface-raised'
            : 'text-slate-600 hover:text-[#111816] hover:bg-[#f6f5f1]'
      }`}
    >
      <span className={isActive ? 'text-brand-700 dark:text-brand-300' : 'text-slate-400 dark:text-slate-500'}>
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </Link>
  );
}
