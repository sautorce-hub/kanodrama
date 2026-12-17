import React, { useState, useRef, useEffect } from 'react';
import {
  Search,
  X,
  Check,
  Menu,
  Palette,
  User,
  Flame,
  Home,
  Compass,
  Clock,
  Crown,
  Sparkles,
  Mic,
  Bookmark,
  LayoutDashboard,
  Layers,
  Clapperboard,
  Coins,
  ChevronDown,
  Tag,
  Smartphone,
  Bell,
  ShieldCheck,
} from 'lucide-react';
import { KanoDramaLogo } from './CoffeeDramaLogo';
import { PWAInstallButton } from './PWAInstallBanner';
import { LanguageSwitcher } from './LanguageSwitcher';
import { useDramaContext } from '../context/DramaContext';
import { DEFAULT_SITE_ORIGIN, getLanguageIntlLocale } from '../i18n/helpers';
import { KEYWORD_SUBMENU_PAGES } from '../utils/programmaticSeo';
import type {
  AccentThemeId,
  LanguageCode,
  LanguagePreference,
  NavTab,
  ProviderId,
} from '../types/drama';

export interface WatchAlertItem {
  bookId: string;
  provider: string;
  title: string;
  previousChapters: number;
  latestChapters: number;
  seen: boolean;
}

interface NavbarProps {
  activeTab: NavTab;
  selectedProvider?: ProviderId;
  activeSeoPath?: string;
  onSelectTab: (tab: NavTab) => void;
  onOpenProviderHub?: () => void;
  languageLoading: boolean;
  onChangeLanguage: (lang: LanguageCode, pref?: LanguagePreference) => void;
  onOpenSearchModal: () => void;
  watchAlerts?: WatchAlertItem[];
  unreadAlertsCount?: number;
  onMarkAlertsSeen?: () => void;
  onSelectAlertDrama?: (alert: WatchAlertItem) => void;
}

interface DesktopSidebarProps {
  activeTab: NavTab;
  selectedProvider: ProviderId;
  hasActiveSubRoute: boolean;
  activeSeoPath?: string;
  onSelectTab: (tab: NavTab) => void;
  onOpenProviderHub: () => void;
}

const ACCENT_PRESETS: { id: AccentThemeId; name: string; color: string }[] = [
  { id: 'crimson', name: 'Crimson Noir', color: '#EF4444' },
  { id: 'gold', name: 'Espresso Gold', color: '#D4AF37' },
  { id: 'rose', name: 'Royal Rose', color: '#E11D48' },
  { id: 'emerald', name: 'Emerald Jade', color: '#10B981' },
];

function getNavTabPath(tab: NavTab): string {
  switch (tab) {
    case 'reels':
      return '/reels';
    case 'admin':
      return '/admin';
    case 'movies':
      return '/movies';
    case 'providers':
      return '/providers';
    case 'explore':
    case 'anime':
    case 'dubbing':
      return '/explore';
    case 'ranking':
      return '/trending';
    case 'terbaru':
      return '/latest';
    case 'vip':
      return '/vip';
    case 'mylist':
    case 'dashboard':
      return '/account';
    case 'rewards':
      return '/rewards';
    default:
      return '/';
  }
}

function isPlainLeftClick(e: React.MouseEvent): boolean {
  return !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0;
}

export const DesktopSidebar: React.FC<DesktopSidebarProps> = ({
  activeTab,
  selectedProvider,
  hasActiveSubRoute,
  activeSeoPath = '',
  onSelectTab,
  onOpenProviderHub,
}) => {
  const { t, language, user, myListItems, pointsBalance } = useDramaContext();
  const [subMenuExpanded, setSubMenuExpanded] = useState(false);
  const rewardsLabel = t.rewards.navLabel;

  const primaryItems: Array<{
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: 'home', label: t.nav.home, icon: <Home className="w-4 h-4 shrink-0" /> },
    {
      id: 'reels',
      label: language === 'id' ? 'Swipe Reels' : 'Swipe Reels',
      icon: <Smartphone className="w-4 h-4 shrink-0 cd-accent-text" />,
    },
    {
      id: 'explore',
      label: t.nav.explore,
      icon: <Compass className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'ranking',
      label: t.nav.trending,
      icon: <Flame className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'terbaru',
      label: t.nav.latest,
      icon: <Clock className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'vip',
      label: t.nav.vip,
      icon: <Crown className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'anime',
      label: t.nav.anime,
      icon: <Sparkles className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'dubbing',
      label: t.nav.dubbed,
      icon: <Mic className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'mylist',
      label: t.nav.watchlist,
      icon: <Bookmark className="w-4 h-4 shrink-0" />,
      badge: myListItems.length > 0 ? myListItems.length : undefined,
    },
    {
      id: 'rewards',
      label: rewardsLabel,
      icon: <Coins className="w-4 h-4 shrink-0 text-[#D4AF37]" />,
      badge:
        user && typeof pointsBalance === 'number' ? pointsBalance : undefined,
    },
    {
      id: 'dashboard',
      label: t.nav.dashboard,
      icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
    },
  ];

  const isMoviesActive = !hasActiveSubRoute && activeTab === 'movies';

  return (
    <aside
      aria-label="Desktop Sidebar Navigation"
      className="hidden md:flex fixed left-0 top-14 sm:top-16 bottom-0 z-30 w-[72px] lg:w-[216px] flex-col justify-between bg-[var(--cd-bg)]/95 backdrop-blur-xl border-r border-white/10 p-2.5 lg:p-3.5"
    >
      <div className="flex-1 overflow-y-auto scrollbar-none space-y-1">
        {primaryItems.map((item) => {
          const isActive = !hasActiveSubRoute && activeTab === item.id;
          const itemPath = getNavTabPath(item.id);
          return (
            <a
              key={item.id}
              href={`${DEFAULT_SITE_ORIGIN}${itemPath}`}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onSelectTab(item.id);
              }}
              title={item.label}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full min-h-[42px] px-2.5 lg:px-3 py-2 rounded-xl flex items-center justify-center lg:justify-between gap-2.5 text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-[var(--cd-accent-soft)] border border-[var(--cd-accent)]/50 cd-accent-text font-semibold'
                  : 'border border-transparent text-[#A1A1AA] hover:text-white hover:bg-white/5'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {item.icon}
                <span className="hidden lg:inline truncate">{item.label}</span>
              </span>
              {typeof item.badge === 'number' && (
                <span className="hidden lg:inline-flex px-1.5 py-0.5 rounded-full bg-white/10 text-[10px] font-bold tabular-nums text-white shrink-0">
                  {item.badge}
                </span>
              )}
            </a>
          );
        })}

        <a
          href={`${DEFAULT_SITE_ORIGIN}/providers`}
          onClick={(e) => {
            if (!isPlainLeftClick(e)) return;
            e.preventDefault();
            onOpenProviderHub();
          }}
          title={t.nav.providers}
          aria-current={!hasActiveSubRoute && activeTab === 'providers' ? 'page' : undefined}
          className={`w-full min-h-[42px] px-2.5 lg:px-3 py-2 rounded-xl flex items-center justify-center lg:justify-between gap-2.5 text-xs font-medium transition-colors ${
            !hasActiveSubRoute &&
            (activeTab === 'providers' || selectedProvider !== 'All')
              ? 'bg-white/10 border border-white/20 text-white font-semibold'
              : 'border border-transparent text-[#A1A1AA] hover:text-white hover:bg-white/5'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Layers className="w-4 h-4 shrink-0 text-[#D4AF37]" />
            <span className="hidden lg:inline truncate">{t.nav.providers}</span>
          </span>
          {selectedProvider !== 'All' && (
            <span className="hidden lg:inline text-[10px] font-semibold text-[#D4AF37] truncate max-w-[68px]">
              {selectedProvider}
            </span>
          )}
        </a>

        {/* Keyword Sub-Menu Categories (Desktop lg+ collapsible list) */}
        <div className="hidden lg:block pt-3 mt-2 border-t border-white/10">
          <button
            type="button"
            onClick={() => setSubMenuExpanded((prev) => !prev)}
            aria-expanded={subMenuExpanded}
            className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA] hover:text-white transition-colors"
          >
            <span className="inline-flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>{language === 'id' ? 'Sub-Menu Kategori' : 'Category Sub-Menu'}</span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${
                subMenuExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>
          {subMenuExpanded && (
            <nav aria-label="Sub-Menu Kategori" className="mt-1 space-y-0.5">
              {KEYWORD_SUBMENU_PAGES.map((item) => {
                const targetPath = `/sub-menu/${item.slug}`;
                const isSubActive = activeSeoPath === targetPath;
                return (
                  <a
                    key={item.slug}
                    href={`${DEFAULT_SITE_ORIGIN}${targetPath}`}
                    onClick={(e) => {
                      if (!isPlainLeftClick(e)) return;
                      e.preventDefault();
                      window.dispatchEvent(
                        new CustomEvent('kd:navigate-path', {
                          detail: { path: targetPath },
                        })
                      );
                    }}
                    aria-current={isSubActive ? 'page' : undefined}
                    className={`block px-3 py-1.5 rounded-lg text-[11px] leading-snug transition-colors truncate ${
                      isSubActive
                        ? 'bg-[var(--cd-accent-soft)] border border-[var(--cd-accent)]/50 cd-accent-text font-semibold'
                        : 'text-[#A1A1AA] hover:text-white hover:bg-white/5'
                    }`}
                  >
                    {item.label}
                  </a>
                );
              })}
            </nav>
          )}
        </div>
      </div>

      {/* Bottom Anchored Movies & Admin Route Links */}
      <div className="pt-3 mt-2 border-t border-white/10 shrink-0 space-y-1.5">
        <a
          href={`${DEFAULT_SITE_ORIGIN}/movies`}
          onClick={(e) => {
            if (!isPlainLeftClick(e)) return;
            e.preventDefault();
            onSelectTab('movies');
          }}
          title={t.nav.movies}
          aria-current={isMoviesActive ? 'page' : undefined}
          className={`w-full min-h-[42px] px-2.5 lg:px-3 py-2 rounded-xl flex items-center justify-center lg:justify-start gap-2.5 text-xs font-bold transition-all border ${
            isMoviesActive
              ? 'cd-accent-bg border-[var(--cd-accent)] text-white shadow-lg'
              : 'bg-[var(--cd-surface)] border-white/10 text-white hover:border-[var(--cd-accent)] hover:bg-[var(--cd-accent-soft)]'
          }`}
        >
          <Clapperboard
            className={`w-4 h-4 shrink-0 ${
              isMoviesActive ? 'text-white' : 'cd-accent-text'
            }`}
          />
          <span className="hidden lg:inline truncate">{t.nav.movies}</span>
        </a>

        <a
          href={`${DEFAULT_SITE_ORIGIN}/admin`}
          onClick={(e) => {
            if (!isPlainLeftClick(e)) return;
            e.preventDefault();
            onSelectTab('admin');
          }}
          title="Admin Console"
          aria-current={!hasActiveSubRoute && activeTab === 'admin' ? 'page' : undefined}
          className={`w-full min-h-[38px] px-2.5 lg:px-3 py-1.5 rounded-xl flex items-center justify-center lg:justify-start gap-2.5 text-xs font-medium transition-colors ${
            !hasActiveSubRoute && activeTab === 'admin'
              ? 'bg-white/10 text-white font-semibold'
              : 'text-[#A1A1AA] hover:text-white hover:bg-white/5'
          }`}
        >
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span className="hidden lg:inline truncate">Admin Console</span>
        </a>
      </div>
    </aside>
  );
};

export const SubMenuStrip: React.FC<{ activeSeoPath?: string }> = ({
  activeSeoPath = '',
}) => {
  const { language } = useDramaContext();
  return (
    <nav
      aria-label={language === 'id' ? 'Sub-Menu Kategori Populer' : 'Popular Sub-Menu Categories'}
      className="xl:hidden border-b border-white/[0.06] bg-[var(--cd-bg)]/90 px-3 sm:px-6 py-2"
    >
      <div className="max-w-[1440px] mx-auto flex items-center gap-1.5 overflow-x-auto scrollbar-none">
        {KEYWORD_SUBMENU_PAGES.map((item) => {
          const targetPath = `/sub-menu/${item.slug}`;
          const isActive = activeSeoPath === targetPath;
          return (
            <a
              key={item.slug}
              href={`${DEFAULT_SITE_ORIGIN}${targetPath}`}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                window.dispatchEvent(
                  new CustomEvent('kd:navigate-path', {
                    detail: { path: targetPath },
                  })
                );
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 border transition-colors ${
                isActive
                  ? 'bg-[var(--cd-accent-soft)] border-[var(--cd-accent)]/50 cd-accent-text font-semibold'
                  : 'bg-white/[0.03] border-white/10 text-[#D4D4D8] hover:text-white hover:border-white/25'
              }`}
            >
              {item.label}
            </a>
          );
        })}
      </div>
    </nav>
  );
};

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  selectedProvider = 'All',
  activeSeoPath = '',
  onSelectTab,
  onOpenProviderHub,
  languageLoading,
  onChangeLanguage,
  onOpenSearchModal,
  watchAlerts = [],
  unreadAlertsCount = 0,
  onMarkAlertsSeen,
  onSelectAlertDrama,
}) => {
  const {
    language,
    t,
    user,
    authLoading,
    pointsBalance,
    openAuthModal,
    myListItems,
    accentTheme,
    setAccentTheme,
    highContrast,
    setHighContrast,
  } = useDramaContext();
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [alertsMenuOpen, setAlertsMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [avatarBroken, setAvatarBroken] = useState(false);

  const rightRef = useRef<HTMLDivElement>(null);
  const alertsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAvatarBroken(false);
  }, [user?.photoURL]);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (rightRef.current && !rightRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
      if (alertsRef.current && !alertsRef.current.contains(e.target as Node)) {
        setAlertsMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setThemeMenuOpen(false);
        setAlertsMenuOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Keep Movies at the very bottom of the navigation drawer
  const mobileDrawerTabs: { id: NavTab; label: string; icon?: React.ReactNode }[] = [
    { id: 'home', label: t.nav.home },
    {
      id: 'reels',
      label: 'Swipe Reels',
      icon: <Smartphone className="w-4 h-4 cd-accent-text" />,
    },
    { id: 'explore', label: t.nav.explore },
    { id: 'ranking', label: t.nav.trending },
    { id: 'terbaru', label: t.nav.latest },
    { id: 'vip', label: t.nav.vip },
    { id: 'anime', label: t.nav.anime },
    { id: 'dubbing', label: t.nav.dubbed },
    {
      id: 'providers',
      label: t.nav.providers,
      icon: <Layers className="w-4 h-4 text-[#D4AF37]" />,
    },
    { id: 'mylist', label: t.nav.watchlist },
    {
      id: 'rewards',
      label: t.rewards.navLabel,
      icon: <Coins className="w-4 h-4 text-[#D4AF37]" />,
    },
    { id: 'dashboard', label: t.nav.dashboard },
    {
      id: 'movies',
      label: t.nav.movies,
      icon: <Clapperboard className="w-4 h-4 cd-accent-text" />,
    },
  ];

  const mobileGridTabs = mobileDrawerTabs.filter(
    (tab) => tab.id !== 'rewards' && tab.id !== 'movies'
  );
  const mobileRewardsTab = mobileDrawerTabs.find((tab) => tab.id === 'rewards');
  const mobileMoviesTab = mobileDrawerTabs.find((tab) => tab.id === 'movies');

  return (
    <header className="sticky top-0 z-40 bg-[var(--cd-bg)]/95 backdrop-blur-xl border-b border-white/5">
      <div className="max-w-[1600px] mx-auto px-2.5 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-1.5 sm:gap-4">
        {/* Left Zone: Brand Logo (never compressed or overlapped on mobile) */}
        <div className="flex items-center gap-3 shrink-0">
          <a
            href={`${DEFAULT_SITE_ORIGIN}/`}
            onClick={(e) => {
              if (!isPlainLeftClick(e)) return;
              e.preventDefault();
              onSelectTab('home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-accent)] rounded-lg shrink-0 inline-flex"
            aria-label="KanoDrama Home"
          >
            <KanoDramaLogo />
          </a>
        </div>

        {/* Center Zone (Desktop md+): Clean Primary Single-Line Nav Links */}
        <nav
          aria-label="Primary Navigation"
          className="hidden md:flex items-center gap-5 lg:gap-6 text-sm font-medium min-w-0"
        >
          {(
            [
              { id: 'home', label: t.nav.home },
              { id: 'reels', label: 'Swipe Reels' },
              { id: 'explore', label: t.nav.explore },
              { id: 'providers', label: t.nav.providers },
              { id: 'movies', label: t.nav.movies },
              { id: 'rewards', label: t.rewards.shortUnit },
            ] as Array<{ id: NavTab; label: string }>
          ).map((navItem) => {
            const isActive =
              !activeSeoPath &&
              (activeTab === navItem.id ||
                (navItem.id === 'providers' && selectedProvider !== 'All'));
            return (
              <a
                key={navItem.id}
                href={`${DEFAULT_SITE_ORIGIN}${getNavTabPath(navItem.id)}`}
                onClick={(e) => {
                  if (!isPlainLeftClick(e)) return;
                  e.preventDefault();
                  if (navItem.id === 'providers' && onOpenProviderHub) {
                    onOpenProviderHub();
                  } else {
                    onSelectTab(navItem.id);
                  }
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                  isActive
                    ? 'border-[var(--cd-accent)] text-white font-semibold'
                    : 'border-transparent text-[#A1A1AA] hover:text-white'
                }`}
              >
                {navItem.label}
              </a>
            );
          })}
        </nav>

        {/* Right Zone: Quick Provider Hub, Search, Episode Alerts Bell, Theme/Lang, Account */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0">
          {/* Quick Provider Selector (Visible on Mobile & Desktop) */}
          <button
            type="button"
            onClick={() => {
              if (onOpenProviderHub) {
                onOpenProviderHub();
              } else {
                onSelectTab('providers');
              }
            }}
            aria-label={t.providers.hubTitle}
            className={`inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[38px] rounded-xl border text-xs font-semibold transition-colors shrink-0 whitespace-nowrap ${
              activeTab === 'providers' || selectedProvider !== 'All'
                ? 'bg-[var(--cd-accent-soft)] border-[var(--cd-accent)] text-white'
                : 'bg-[var(--cd-surface)] border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-[#FAFAFA]'
            }`}
          >
            <Layers className="w-4 h-4 md:w-3.5 md:h-3.5 text-[#D4AF37] shrink-0" />
            <span className="max-w-[74px] sm:max-w-[110px] truncate">
              {selectedProvider === 'All' ? t.nav.providers : selectedProvider}
            </span>
          </button>

          {/* Search Trigger */}
          <button
            type="button"
            onClick={onOpenSearchModal}
            className="inline-flex items-center justify-center gap-1.5 p-2 md:px-3 md:py-1.5 min-h-[38px] rounded-xl bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-xs text-[#FAFAFA] hover:text-white transition-colors shrink-0 whitespace-nowrap"
            aria-label={t.nav.search}
          >
            <Search className="w-4 h-4 md:w-3.5 md:h-3.5 cd-accent-text" />
            <span className="hidden lg:inline text-[#A1A1AA]">
              {t.nav.search}
            </span>
          </button>

          {/* Watchlist New-Episode Alert Bell */}
          <div ref={alertsRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setAlertsMenuOpen((prev) => !prev);
                setThemeMenuOpen(false);
                if (!alertsMenuOpen && unreadAlertsCount > 0 && onMarkAlertsSeen) {
                  onMarkAlertsSeen();
                }
              }}
              aria-label={
                language === 'id' ? 'Notifikasi Episode Baru' : 'New Episode Alerts'
              }
              className="relative p-2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-[#FAFAFA] transition-colors shrink-0"
            >
              <Bell className="w-4 h-4" />
              {unreadAlertsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full cd-accent-bg text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                  {unreadAlertsCount}
                </span>
              )}
            </button>

            {alertsMenuOpen && (
              <div className="fixed inset-x-3 top-[3.75rem] sm:inset-auto sm:absolute sm:right-0 sm:top-full sm:mt-2 sm:w-80 rounded-2xl bg-[#141418]/98 backdrop-blur-xl border border-white/15 shadow-2xl p-3 z-50 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-white">
                    {language === 'id' ? 'Pembaruan Watchlist' : 'Watchlist Updates'}
                  </p>
                  {watchAlerts.length > 0 && onMarkAlertsSeen && (
                    <button
                      type="button"
                      onClick={onMarkAlertsSeen}
                      className="text-[11px] font-medium text-[#A1A1AA] hover:text-white"
                    >
                      {language === 'id' ? 'Tandai dibaca' : 'Mark read'}
                    </button>
                  )}
                </div>

                {watchAlerts.length === 0 ? (
                  <p className="text-xs text-[#A1A1AA] py-3 text-center">
                    {language === 'id'
                      ? 'Belum ada episode baru dari daftar tontonmu.'
                      : 'No new episode alerts for your watchlist yet.'}
                  </p>
                ) : (
                  <div className="max-h-64 overflow-y-auto space-y-1.5">
                    {watchAlerts.map((alert) => (
                      <button
                        key={`${alert.provider}:${alert.bookId}`}
                        type="button"
                        onClick={() => {
                          setAlertsMenuOpen(false);
                          onSelectAlertDrama?.(alert);
                        }}
                        className="w-full text-left p-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 transition-colors space-y-0.5"
                      >
                        <p className="text-xs font-semibold text-white truncate">
                          {alert.title}
                        </p>
                        <p className="text-[11px] text-[#A1A1AA] tabular-nums">
                          {alert.provider} · Ep {alert.previousChapters} →{' '}
                          <span className="cd-accent-text font-semibold">
                            Ep {alert.latestChapters}
                          </span>
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <PWAInstallButton variant="header" />

          {/* Accent Theme & Contrast Customizer */}
          <div ref={rightRef} className="relative hidden sm:block">
            <button
              type="button"
              onClick={() => {
                setThemeMenuOpen((prev) => !prev);
                setAlertsMenuOpen(false);
                setMobileMenuOpen(false);
              }}
              aria-label={t.engagement.themeTitle}
              aria-expanded={themeMenuOpen}
              className="p-2 min-h-[38px] rounded-xl bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-[#FAFAFA] transition-colors"
            >
              <Palette className="w-4 h-4 cd-accent-text" />
            </button>

            {themeMenuOpen && (
              <div className="fixed inset-x-3 top-[3.75rem] sm:inset-auto sm:absolute sm:right-0 sm:top-full sm:mt-2 sm:w-56 rounded-2xl bg-[#141418]/95 backdrop-blur-xl border border-white/15 shadow-2xl p-3 z-50 space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                  {t.engagement.themeTitle}
                </p>
                <div className="space-y-1">
                  {ACCENT_PRESETS.map((preset) => {
                    const active = accentTheme === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setAccentTheme(preset.id)}
                        className={`w-full px-2.5 py-2 rounded-xl text-left text-xs flex items-center justify-between transition-colors ${
                          active
                            ? 'bg-white/10 text-white font-semibold'
                            : 'text-[#D4D4D8] hover:bg-white/5'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-white/25"
                            style={{ backgroundColor: preset.color }}
                          />
                          <span>{preset.name}</span>
                        </span>
                        {active && <Check className="w-3.5 h-3.5 text-white" />}
                      </button>
                    );
                  })}
                </div>

                <div className="pt-2 border-t border-white/10 flex items-center justify-between">
                  <span className="text-xs text-[#A1A1AA]">
                    {t.engagement.contrastLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHighContrast(!highContrast)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                      highContrast
                        ? 'cd-accent-bg border-[var(--cd-accent)] text-white'
                        : 'bg-[#18181D] border-white/10 text-[#D4D4D8]'
                    }`}
                  >
                    {highContrast
                      ? t.engagement.highContrast
                      : t.engagement.standardContrast}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Language Switcher */}
          <div className="hidden sm:block">
            <LanguageSwitcher
              variant="header"
              loading={languageLoading}
              onChangeLanguage={onChangeLanguage}
            />
          </div>

          {/* Desktop Account / Google Sign-In Button */}
          {authLoading && !user ? (
            <div
              className="hidden md:inline-flex items-center gap-2 px-3 py-1.5 min-h-[34px] rounded-full bg-[var(--cd-surface)] border border-[var(--cd-border)] shrink-0"
              aria-hidden="true"
            >
              <span className="w-5 h-5 rounded-full skeleton-espresso shrink-0" />
              <span className="w-14 h-3 rounded skeleton-espresso" />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => openAuthModal()}
              aria-label={user ? t.nav.account : t.nav.login}
              className="hidden md:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-full bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
            >
              {user ? (
                <>
                  {user.photoURL && !avatarBroken ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarBroken(true)}
                      className="w-5 h-5 rounded-full object-cover shrink-0 border border-white/25"
                    />
                  ) : (
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                      style={{ backgroundColor: user.avatarColor }}
                    >
                      {user.avatarInitials}
                    </span>
                  )}
                  <span className="max-w-[90px] truncate">
                    {user.displayName.split(' ')[0]}
                  </span>
                </>
              ) : (
                <>
                  <User className="w-3.5 h-3.5 cd-accent-text" />
                  <span>{t.nav.login}</span>
                </>
              )}
            </button>
          )}

          {/* Mobile Drawer Trigger */}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen((prev) => !prev);
              setThemeMenuOpen(false);
            }}
            className="md:hidden p-1.5 sm:p-2 rounded-lg bg-[var(--cd-surface)] border border-[var(--cd-border)] text-[#FAFAFA] hover:border-[var(--cd-accent)] transition-colors shrink-0"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? (
              <X className="w-4 h-4" />
            ) : (
              <Menu className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Responsive Mobile Menu Drawer (Theme, Contrast, Language & Clean Navigation Grid) */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-white/10 bg-[var(--cd-bg)]/98 backdrop-blur-xl max-h-[calc(100dvh-3.5rem)] overflow-y-auto overscroll-contain px-3.5 py-3.5 space-y-3.5 shadow-2xl">
          {/* Display Theme, Contrast & Language Controls (moved from cramped mobile top bar) */}
          <div className="rounded-2xl bg-[var(--cd-surface)] border border-white/10 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                <Palette className="w-3.5 h-3.5 cd-accent-text" />
                <span>{t.engagement.themeTitle}</span>
              </span>
              <button
                type="button"
                onClick={() => setHighContrast(!highContrast)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                  highContrast
                    ? 'cd-accent-bg border-[var(--cd-accent)] text-white'
                    : 'bg-black/30 border-white/10 text-[#D4D4D8]'
                }`}
              >
                {highContrast
                  ? t.engagement.highContrast
                  : t.engagement.standardContrast}
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {ACCENT_PRESETS.map((preset) => {
                const active = accentTheme === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setAccentTheme(preset.id)}
                    aria-label={preset.name}
                    aria-pressed={active}
                    className={`px-2 py-2 rounded-xl text-[11px] flex flex-col items-center justify-center gap-1 border transition-colors ${
                      active
                        ? 'bg-white/10 border-white/30 text-white font-semibold'
                        : 'bg-black/25 border-white/5 text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full border border-white/30 shrink-0"
                      style={{ backgroundColor: preset.color }}
                    />
                    <span className="truncate w-full text-center">
                      {preset.name.split(' ')[0]}
                    </span>
                  </button>
                );
              })}
            </div>

            <LanguageSwitcher
              variant="drawer"
              loading={languageLoading}
              onChangeLanguage={onChangeLanguage}
            />
          </div>

          {/* Primary Navigation Grid */}
          <div className="grid grid-cols-2 gap-1.5">
            {mobileGridTabs.map((tab) => {
              const isActive = activeTab === tab.id;
              const tabPath = getNavTabPath(tab.id);
              return (
                <a
                  key={tab.id}
                  href={`${DEFAULT_SITE_ORIGIN}${tabPath}`}
                  onClick={(e) => {
                    if (!isPlainLeftClick(e)) return;
                    e.preventDefault();
                    onSelectTab(tab.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between gap-2 border transition-colors ${
                    isActive
                      ? 'bg-[var(--cd-accent-soft)] border-[var(--cd-accent)]/45 cd-accent-text font-semibold'
                      : 'bg-white/[0.03] border-white/5 text-[#FAFAFA] hover:bg-white/[0.07]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    {tab.icon}
                    <span className="truncate">{tab.label}</span>
                  </span>
                  {tab.id === 'mylist' && myListItems.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-white/10 text-[10px] font-bold tabular-nums shrink-0">
                      {myListItems.length}
                    </span>
                  )}
                </a>
              );
            })}
          </div>

          {/* Mobile Drawer Keyword Sub-Menu Grid */}
          <div className="pt-2 border-t border-white/10 space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#D4AF37]">
              {language === 'id' ? 'Sub-Menu Kategori Drama' : 'Drama Sub-Menu Categories'}
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {KEYWORD_SUBMENU_PAGES.map((item) => {
                const targetPath = `/sub-menu/${item.slug}`;
                return (
                  <a
                    key={item.slug}
                    href={`${DEFAULT_SITE_ORIGIN}${targetPath}`}
                    onClick={(e) => {
                      if (!isPlainLeftClick(e)) return;
                      e.preventDefault();
                      setMobileMenuOpen(false);
                      window.dispatchEvent(
                        new CustomEvent('kd:navigate-path', {
                          detail: { path: targetPath },
                        })
                      );
                    }}
                    className="min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-medium flex items-center bg-white/[0.03] border border-white/5 text-[#E4E4E7] hover:text-white hover:bg-white/[0.07] transition-colors"
                  >
                    <span className="truncate">{item.label}</span>
                  </a>
                );
              })}
            </div>
          </div>

          {/* Dedicated Poin & Referral Shortcut Row */}
          {mobileRewardsTab && (
            <a
              href={`${DEFAULT_SITE_ORIGIN}/rewards`}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onSelectTab('rewards');
                setMobileMenuOpen(false);
              }}
              className={`w-full min-h-[42px] px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2 border transition-colors ${
                activeTab === 'rewards'
                  ? 'bg-[#D4AF37] border-[#D4AF37] text-[#09090B]'
                  : 'bg-[#D4AF37]/12 border-[#D4AF37]/35 text-[#FDE68A]'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Coins
                  className={`w-4 h-4 shrink-0 ${
                    activeTab === 'rewards' ? 'text-[#09090B]' : 'text-[#D4AF37]'
                  }`}
                />
                <span>{mobileRewardsTab.label}</span>
              </span>
              {user && typeof pointsBalance === 'number' && (
                <span className="tabular-nums font-extrabold">
                  {pointsBalance.toLocaleString(getLanguageIntlLocale(language))} {t.rewards.shortUnit}
                </span>
              )}
            </a>
          )}

          {/* Movies Anchored at Bottom */}
          {mobileMoviesTab && (
            <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
              <a
                href={`${DEFAULT_SITE_ORIGIN}/movies`}
                onClick={(e) => {
                  if (!isPlainLeftClick(e)) return;
                  e.preventDefault();
                  onSelectTab('movies');
                  setMobileMenuOpen(false);
                }}
                className={`flex-1 min-h-[42px] px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between border transition-colors ${
                  activeTab === 'movies'
                    ? 'cd-accent-bg border-[var(--cd-accent)] text-white'
                    : 'bg-white/[0.04] border-white/10 text-[#FAFAFA] hover:bg-white/[0.08]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  {mobileMoviesTab.icon}
                  <span>{mobileMoviesTab.label}</span>
                </span>
              </a>
              <PWAInstallButton
                variant="menu"
                onAction={() => setMobileMenuOpen(false)}
              />
            </div>
          )}
        </div>
      )}
    </header>
  );
};
