import { Link, useRouterState } from "@tanstack/react-router";
import {
  BookOpen,
  Briefcase,
  FlaskConical,
  Home,
  LogOut,
  Menu,
  MessageCircle,
  PauseCircle,
  Settings,
  Sparkles,
  Users,
  Wand2,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

interface NavItem {
  label: string;
  to: string;
  icon: typeof Home;
  matchPrefix?: string;
  badge?: string;
}

interface NavSection {
  heading: string;
  items: readonly NavItem[];
}

const NAV_SECTIONS: readonly NavSection[] = [
  {
    heading: "WORKSPACE",
    items: [
      { label: "Home", to: "/", icon: Home },
      {
        label: "Quick Setup (AI)",
        to: "/setup",
        icon: Wand2,
        matchPrefix: "/setup",
        badge: "MCP",
      },
    ],
  },
  {
    heading: "MESSAGING & AI",
    items: [
      {
        label: "WhatsApp Chats",
        to: "/inbox",
        icon: MessageCircle,
        matchPrefix: "/inbox",
      },
      {
        label: "Business Knowledge",
        to: "/kb",
        icon: BookOpen,
        matchPrefix: "/kb",
      },
      {
        label: "Test Replies",
        to: "/playground",
        icon: FlaskConical,
        matchPrefix: "/playground",
      },
    ],
  },
  {
    heading: "CRM",
    items: [
      {
        label: "Customers",
        to: "/crm/contacts",
        icon: Users,
        matchPrefix: "/crm/contacts",
      },
      {
        label: "Sales Leads",
        to: "/crm/deals",
        icon: Briefcase,
        matchPrefix: "/crm/deals",
      },
    ],
  },
  {
    heading: "SYSTEM",
    items: [
      {
        label: "Settings & Keys",
        to: "/settings",
        icon: Settings,
        matchPrefix: "/settings",
      },
    ],
  },
];

const ALL_NAV_ITEMS: readonly NavItem[] = NAV_SECTIONS.flatMap((section) => section.items);

export interface AppShellProps {
  children: ReactNode;
  globalPaused: boolean;
  onLogout: () => Promise<void> | void;
  loggingOut?: boolean;
}

function isNavItemActive(pathname: string, item: NavItem): boolean {
  if (item.to === "/") return pathname === "/";
  const prefix = item.matchPrefix ?? item.to;
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function getPageTitle(pathname: string): string {
  const match = ALL_NAV_ITEMS.find((item) => isNavItemActive(pathname, item));
  if (match) return match.label;
  if (pathname.startsWith("/inbox/")) return "WhatsApp Conversation";
  return "WhatsApp AI Reply";
}

export function AppShell({
  children,
  globalPaused,
  onLogout,
  loggingOut = false,
}: AppShellProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (drawerOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
      openBtnRef.current?.focus();
    }
  }, [drawerOpen]);

  // Close mobile drawer after navigating to a new route.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  const activeTitle = getPageTitle(pathname);

  const renderNavSections = (onNavigate?: () => void) => (
    <div className="space-y-3.5">
      {NAV_SECTIONS.map((section) => (
        <div key={section.heading} className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[10px] font-semibold tracking-wider text-emerald-200/55 uppercase">
            {section.heading}
          </div>
          <ul className="space-y-0.5">
            {section.items.map((item) => {
              const Icon = item.icon;
              const active = isNavItemActive(pathname, item);
              return (
                <li key={item.to}>
                  <Link
                    to={item.to as never}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={`group flex min-h-9 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
                      active
                        ? "bg-white/15 text-white shadow-xs ring-1 ring-inset ring-white/20"
                        : "text-emerald-100/80 hover:bg-white/8 hover:text-white"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`h-4 w-4 shrink-0 transition-colors ${
                          active
                            ? "text-[#7ef2d4]"
                            : "text-emerald-300/75 group-hover:text-[#7ef2d4]"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate leading-snug">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold tracking-wide uppercase ${
                          active
                            ? "bg-[#00a884] text-white"
                            : "bg-emerald-400/20 text-[#7ef2d4] ring-1 ring-inset ring-emerald-300/30"
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );

  const brandHeader = (
    <div className="flex items-center gap-2.5">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#00c49a] to-[#008f70] text-white shadow-sm shadow-black/20 ring-1 ring-white/20">
        <MessageCircle className="h-4 w-4" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <div className="truncate text-sm font-bold tracking-tight text-white">
          WhatsApp AI Reply
        </div>
        <p className="truncate text-[10px] font-medium text-emerald-200/75">
          Business Concierge &amp; CRM
        </p>
      </div>
    </div>
  );

  const sidebarFooterCard = (onNavigate?: () => void) => (
    <div className="shrink-0 space-y-1.5 border-t border-white/10 p-2.5">
      <Link
        to={"/settings" as never}
        search={{ tab: "behavior" } as never}
        onClick={onNavigate}
        className={`flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold ring-1 ring-inset transition-colors ${
          globalPaused
            ? "bg-amber-400/15 text-amber-100 ring-amber-300/35 hover:bg-amber-400/20"
            : "bg-emerald-400/15 text-emerald-50 ring-emerald-300/30 hover:bg-emerald-400/20"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {globalPaused ? (
            <PauseCircle className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#7ef2d4]" aria-hidden="true" />
          )}
          <span className="truncate">
            {globalPaused ? "Auto-Reply Paused" : "Auto-Reply Ready"}
          </span>
        </span>
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${
            globalPaused ? "bg-amber-400" : "bg-[#4ade80] shadow-[0_0_8px_#4ade80]"
          }`}
          aria-hidden="true"
        />
      </Link>

      <Link
        to={"/setup" as never}
        onClick={onNavigate}
        className="flex items-center justify-between rounded-lg bg-white/6 px-2.5 py-1.5 text-[11px] font-medium text-emerald-100/85 ring-1 ring-inset ring-white/10 transition-colors hover:bg-white/12 hover:text-white"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Wand2 className="h-3.5 w-3.5 shrink-0 text-[#7ef2d4]" aria-hidden="true" />
          <span className="truncate">Guided AI Setup</span>
        </span>
        <span className="shrink-0 text-[10px] font-semibold text-[#7ef2d4]">Open →</span>
      </Link>
    </div>
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-[#f4f7f5] text-slate-900">
      <a
        href="#main-content"
        className="visually-hidden fixed top-3 left-3 z-50 rounded-lg bg-[#042f2a] px-4 py-2 text-sm font-semibold text-white shadow-lg"
      >
        Skip to main content
      </a>

      {/* Desktop persistent fixed-height dark-emerald sidebar rail */}
      <aside className="hidden bg-gradient-to-b from-[#042f2a] via-[#063f38] to-[#053530] text-white shadow-xl shadow-emerald-950/15 lg:flex lg:h-dvh lg:w-56 lg:shrink-0 lg:flex-col xl:w-60">
        <div className="shrink-0 border-b border-white/10 px-4 py-3.5">{brandHeader}</div>

        <nav aria-label="Primary" className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3">
          {renderNavSections()}
        </nav>

        {sidebarFooterCard()}
      </aside>

      {/* Mobile native modal <dialog> navigation drawer */}
      <dialog
        ref={dialogRef}
        id="mobile-nav-drawer"
        aria-label="Navigation menu"
        className="nav-drawer-dialog lg:hidden"
        onCancel={(event) => {
          event.preventDefault();
          setDrawerOpen(false);
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current) {
            setDrawerOpen(false);
          }
        }}
      >
        <div className="flex h-dvh w-[min(18rem,86dvw)] flex-col bg-gradient-to-b from-[#042f2a] via-[#063f38] to-[#053530] text-white shadow-2xl">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-3.5">
            {brandHeader}
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close navigation menu"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-emerald-100/80 hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <nav aria-label="Mobile primary" className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3">
            {renderNavSections(() => setDrawerOpen(false))}
          </nav>

          {sidebarFooterCard(() => setDrawerOpen(false))}

          <div className="shrink-0 border-t border-white/10 p-2.5">
            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                void onLogout();
              }}
              disabled={loggingOut}
              className="flex min-h-9 w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/8 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/15 disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{loggingOut ? "Signing out…" : "Sign out"}</span>
            </button>
          </div>
        </div>
      </dialog>

      {/* Main fixed-viewport column */}
      <div className="flex h-dvh min-w-0 flex-1 flex-col overflow-hidden">
        <header className="z-20 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-4 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              ref={openBtnRef}
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              aria-controls="mobile-nav-drawer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="truncate text-sm font-semibold tracking-tight text-slate-900">
              {activeTitle}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              to={"/settings" as never}
              search={{ tab: "behavior" } as never}
              className={`inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold ring-1 ring-inset transition-colors ${
                globalPaused
                  ? "bg-amber-50 text-amber-800 ring-amber-300/90 hover:bg-amber-100"
                  : "bg-emerald-50 text-[#075e54] ring-emerald-300/80 hover:bg-emerald-100"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  globalPaused ? "bg-amber-500" : "bg-[#00a884]"
                }`}
                aria-hidden="true"
              />
              <span>{globalPaused ? "AI Paused" : "AI Active"}</span>
            </Link>

            <button
              type="button"
              onClick={() => void onLogout()}
              disabled={loggingOut}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-950 disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">
                {loggingOut ? "Signing out…" : "Sign out"}
              </span>
              <span className="sm:hidden">Out</span>
            </button>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto focus:outline-none"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
