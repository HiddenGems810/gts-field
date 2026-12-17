"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ThemeToggle from "@/components/theme-toggle";
import NotificationBell from "@/components/chrome/NotificationBell";
import ArrowIcon from "@/components/arrow-icon";
import {
  computeVisibleNavCount,
  getDisplayInitials,
  type NavDestination,
  type SecondaryHeaderAction,
  type WorkspaceSwitchAction,
} from "@/lib/navigation";

const NAV_GAP_PX = 4;
const MOBILE_DRAWER_MAX_WIDTH = 767;

export default function AuthenticatedHeader({
  brandHref,
  brandLabel = "GTS",
  onBrandClick,
  subtitle,
  destinations = [],
  activeId,
  onSelectDestination,
  workspaceSwitch,
  secondaryAction,
  displayName,
  email,
  role,
  onSignOut,
}: {
  brandHref: string;
  brandLabel?: string;
  onBrandClick?: () => void;
  subtitle?: string;
  destinations?: NavDestination[];
  activeId?: string;
  onSelectDestination?: (id: string) => void;
  workspaceSwitch?: WorkspaceSwitchAction;
  secondaryAction?: SecondaryHeaderAction;
  displayName: string;
  email?: string;
  role: string;
  onSignOut: () => void | Promise<void>;
}) {
  const orderedDestinations = useMemo(
    () => [...destinations].sort((a, b) => a.priority - b.priority),
    [destinations],
  );

  const headerRef = useRef<HTMLElement | null>(null);
  const centerRef = useRef<HTMLDivElement | null>(null);
  const measureListRef = useRef<HTMLDivElement | null>(null);
  const measureMoreRef = useRef<HTMLSpanElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const accountTriggerRef = useRef<HTMLButtonElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);

  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [visibleCount, setVisibleCount] = useState<number>(orderedDestinations.length);
  const [moreOpen, setMoreOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const recalculateLayout = useCallback(() => {
    if (typeof window === "undefined") return;
    const mobile = window.innerWidth <= MOBILE_DRAWER_MAX_WIDTH;
    setIsMobileViewport(mobile);

    if (orderedDestinations.length === 0) {
      setVisibleCount(0);
      return;
    }

    if (mobile) {
      setVisibleCount(0);
      return;
    }

    const centerEl = centerRef.current;
    const measureEl = measureListRef.current;
    if (!centerEl || !measureEl) return;

    const available = centerEl.getBoundingClientRect().width;
    const itemEls = Array.from(measureEl.children) as HTMLElement[];
    const itemWidths = itemEls.map((el) => Math.ceil(el.getBoundingClientRect().width));
    const moreWidth = Math.ceil(measureMoreRef.current?.getBoundingClientRect().width ?? 92);

    const nextVisible = computeVisibleNavCount({
      containerWidth: available,
      itemWidths,
      moreButtonWidth: moreWidth,
      gapPx: NAV_GAP_PX,
      safetyBufferPx: 14,
    });
    setVisibleCount(nextVisible);
  }, [orderedDestinations.length]);

  useLayoutEffect(() => {
    const raf = window.requestAnimationFrame(recalculateLayout);
    return () => window.cancelAnimationFrame(raf);
  }, [recalculateLayout, orderedDestinations]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const ro = new ResizeObserver(() => {
      recalculateLayout();
    });
    if (headerRef.current) ro.observe(headerRef.current);
    if (centerRef.current) ro.observe(centerRef.current);
    const onResize = () => recalculateLayout();
    window.addEventListener("resize", onResize);
    if (document.fonts && typeof document.fonts.ready?.then === "function") {
      document.fonts.ready.then(() => recalculateLayout()).catch(() => {});
    }
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [recalculateLayout]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      if (isMobileViewport) {
        setMoreOpen(false);
      } else {
        setDrawerOpen(false);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isMobileViewport]);

  // Escape key & outside-click dismissal with focus restoration
  useEffect(() => {
    if (!moreOpen && !accountOpen && !drawerOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (moreOpen) {
          setMoreOpen(false);
          moreTriggerRef.current?.focus();
        } else if (accountOpen) {
          setAccountOpen(false);
          accountTriggerRef.current?.focus();
        } else if (drawerOpen) {
          setDrawerOpen(false);
          drawerTriggerRef.current?.focus();
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        moreOpen &&
        !moreMenuRef.current?.contains(target) &&
        !moreTriggerRef.current?.contains(target)
      ) {
        setMoreOpen(false);
      }
      if (
        accountOpen &&
        !accountMenuRef.current?.contains(target) &&
        !accountTriggerRef.current?.contains(target)
      ) {
        setAccountOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [moreOpen, accountOpen, drawerOpen]);

  useEffect(() => {
    if (drawerOpen) {
      drawerCloseRef.current?.focus();
    }
  }, [drawerOpen]);

  const primaryItems = isMobileViewport ? [] : orderedDestinations.slice(0, visibleCount);
  const overflowItems = isMobileViewport ? orderedDestinations : orderedDestinations.slice(visibleCount);
  const activeInOverflow = overflowItems.some((item) => item.id === activeId);
  const hasDestinations = orderedDestinations.length > 0;
  const showMobileDrawerTrigger = hasDestinations && (isMobileViewport || visibleCount === 0);

  function activateDestination(item: NavDestination) {
    setMoreOpen(false);
    setDrawerOpen(false);
    if (onSelectDestination) {
      onSelectDestination(item.id);
    } else if (item.href && typeof window !== "undefined") {
      window.location.assign(item.href);
    }
  }

  function handleMenuArrowKeys(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const focusables = Array.from(
      e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]"),
    );
    if (focusables.length === 0) return;
    e.preventDefault();
    const idx = focusables.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Home") focusables[0].focus();
    else if (e.key === "End") focusables[focusables.length - 1].focus();
    else if (e.key === "ArrowDown") focusables[(idx + 1) % focusables.length].focus();
    else if (e.key === "ArrowUp") focusables[(idx - 1 + focusables.length) % focusables.length].focus();
  }

  const initials = getDisplayInitials(displayName);
  const formattedRole = role.replaceAll("_", " ");

  return (
    <>
      <header className="gts-hdr" ref={headerRef}>
        <a className="gts-skip-link" href="#gts-main-content">
          Skip to main content
        </a>
        {/* LEFT: Brand Identity */}
        <div className="gts-hdr-left">
          <a
            className="gts-hdr-brand"
            href={brandHref}
            aria-label={`${brandLabel} Home`}
            onClick={(e) => {
              if (onBrandClick) {
                e.preventDefault();
                onBrandClick();
              }
            }}
          >
            <img
              src="/brand/gts-field-wordmark.png"
              alt={brandLabel}
              width="493"
              height="105"
            />
          </a>
        </div>

        {/* CENTER: Priority-Plus Primary Navigation (or workspace title when no nav destinations) */}
        <div className="gts-hdr-center" ref={centerRef}>
          {hasDestinations ? (
            <>
              {/* Offscreen exact-width measurement rail for ResizeObserver */}
              <div
                className="gts-hdr-measure"
                aria-hidden="true"
                style={{ position: "absolute", visibility: "hidden", pointerEvents: "none", height: 0, overflow: "hidden" }}
              >
                <div ref={measureListRef} className="gts-hdr-measure-list">
                  {orderedDestinations.map((item) => (
                    <span key={item.id} className="gts-nav-item">
                      <span>{item.label}</span>
                      {typeof item.count === "number" && item.count > 0 && (
                        <em className="gts-nav-badge">{item.count > 99 ? "99+" : item.count}</em>
                      )}
                    </span>
                  ))}
                </div>
                <span ref={measureMoreRef} className="gts-nav-item gts-nav-more-btn">
                  <span>More</span>
                  <span aria-hidden="true">▾</span>
                </span>
              </div>

              {!showMobileDrawerTrigger && (
                <nav className="gts-hdr-nav" aria-label="Business Hub navigation">
                  {primaryItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`gts-nav-item${activeId === item.id ? " is-active" : ""}`}
                      aria-current={activeId === item.id ? "page" : undefined}
                      onClick={() => activateDestination(item)}
                    >
                      <span>{item.label}</span>
                      {typeof item.count === "number" && item.count > 0 && (
                        <em className="gts-nav-badge">{item.count > 99 ? "99+" : item.count}</em>
                      )}
                    </button>
                  ))}

                  {overflowItems.length > 0 && (
                    <div className="gts-menu-anchor">
                      <button
                        ref={moreTriggerRef}
                        type="button"
                        className={`gts-nav-item gts-nav-more-btn${activeInOverflow ? " is-active" : ""}`}
                        aria-haspopup="menu"
                        aria-expanded={moreOpen}
                        aria-controls="gts-more-nav-menu"
                        onClick={() => {
                          setAccountOpen(false);
                          setMoreOpen((v) => !v);
                        }}
                      >
                        <span>More</span>
                        <span className="gts-caret" aria-hidden="true">▾</span>
                      </button>

                      {moreOpen && (
                        <div
                          id="gts-more-nav-menu"
                          ref={moreMenuRef}
                          role="menu"
                          aria-label="More destinations"
                          className="gts-popover-menu"
                          onKeyDown={handleMenuArrowKeys}
                        >
                          {overflowItems.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              role="menuitem"
                              className={`gts-popover-item${activeId === item.id ? " is-active" : ""}`}
                              aria-current={activeId === item.id ? "page" : undefined}
                              onClick={() => activateDestination(item)}
                            >
                              <span>{item.label}</span>
                              {typeof item.count === "number" && item.count > 0 && (
                                <em className="gts-nav-badge">{item.count > 99 ? "99+" : item.count}</em>
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </nav>
              )}
            </>
          ) : subtitle ? (
            <div className="gts-hdr-subtitle">
              <span>GEORGIA TECHNOLOGY SYSTEMS</span>
              <strong>{subtitle}</strong>
            </div>
          ) : null}
        </div>

        {/* RIGHT: Theme Control, Optional Workspace Switch, Consolidated Account Menu & Mobile Menu Trigger */}
        <div className="gts-hdr-right">
          {secondaryAction && (
            <button
              type="button"
              className="gts-hdr-pill gts-hdr-desktop-only"
              aria-pressed={secondaryAction.active}
              onClick={secondaryAction.onClick}
            >
              <span>{secondaryAction.label}</span>
            </button>
          )}

          {workspaceSwitch && (
            <a className="gts-hdr-pill gts-hdr-desktop-only" href={workspaceSwitch.href}>
              <span>{workspaceSwitch.label}</span>
              <ArrowIcon />
            </a>
          )}

          <NotificationBell />
          <ThemeToggle />

          <div className="gts-menu-anchor">
            <button
              ref={accountTriggerRef}
              type="button"
              className="gts-account-btn"
              aria-label={`Account menu for ${displayName}`}
              aria-haspopup="menu"
              aria-expanded={accountOpen}
              aria-controls="gts-account-menu"
              onClick={() => {
                setMoreOpen(false);
                setDrawerOpen(false);
                setAccountOpen((v) => !v);
              }}
            >
              <span className="gts-account-avatar" aria-hidden="true">{initials}</span>
              <span className="gts-account-label">
                <strong>{displayName}</strong>
                <small>{formattedRole}</small>
              </span>
              <span className="gts-caret gts-account-caret" aria-hidden="true">▾</span>
            </button>

            {accountOpen && (
              <div
                id="gts-account-menu"
                ref={accountMenuRef}
                role="menu"
                aria-label="Account actions"
                className="gts-popover-menu gts-account-popover"
                onKeyDown={handleMenuArrowKeys}
              >
                <div className="gts-account-summary">
                  <strong>{displayName}</strong>
                  <span>{formattedRole}</span>
                  {email && <small>{email}</small>}
                </div>

                {workspaceSwitch && (
                  <a
                    role="menuitem"
                    className="gts-popover-item"
                    href={workspaceSwitch.href}
                    onClick={() => setAccountOpen(false)}
                  >
                    <span>{workspaceSwitch.label}</span>
                    <ArrowIcon />
                  </a>
                )}

                {secondaryAction && (
                  <button
                    type="button"
                    role="menuitem"
                    className="gts-popover-item"
                    onClick={() => {
                      setAccountOpen(false);
                      secondaryAction.onClick();
                    }}
                  >
                    <span>{secondaryAction.label}</span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  className="gts-popover-item is-danger"
                  onClick={() => {
                    setAccountOpen(false);
                    void onSignOut();
                  }}
                >
                  <span>Sign out</span>
                </button>
              </div>
            )}
          </div>

          {showMobileDrawerTrigger && (
            <button
              ref={drawerTriggerRef}
              type="button"
              className="gts-drawer-trigger"
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              aria-controls="gts-mobile-nav-drawer"
              onClick={() => {
                setAccountOpen(false);
                setMoreOpen(false);
                setDrawerOpen(true);
              }}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M3 5.5H17M3 10H17M3 14.5H17" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              </svg>
            </button>
          )}
        </div>
      </header>

      {/* Accessible Mobile Navigation Drawer */}
      {drawerOpen && (
        <div
          className="gts-drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setDrawerOpen(false);
              drawerTriggerRef.current?.focus();
            }
          }}
        >
          <div
            id="gts-mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className="gts-drawer-panel"
          >
            <div className="gts-drawer-head">
              <div className="gts-drawer-identity">
                <strong>{displayName}</strong>
                <span>{formattedRole}</span>
              </div>
              <button
                ref={drawerCloseRef}
                type="button"
                className="gts-drawer-close"
                aria-label="Close navigation menu"
                onClick={() => {
                  setDrawerOpen(false);
                  drawerTriggerRef.current?.focus();
                }}
              >
                ✕
              </button>
            </div>

            <nav className="gts-drawer-nav" aria-label="Mobile navigation">
              {orderedDestinations.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`gts-drawer-item${activeId === item.id ? " is-active" : ""}`}
                  aria-current={activeId === item.id ? "page" : undefined}
                  onClick={() => activateDestination(item)}
                >
                  <span>{item.label}</span>
                  {typeof item.count === "number" && item.count > 0 && (
                    <em className="gts-nav-badge">{item.count > 99 ? "99+" : item.count}</em>
                  )}
                </button>
              ))}
            </nav>

            <div className="gts-drawer-foot">
              {workspaceSwitch && (
                <a className="gts-drawer-link" href={workspaceSwitch.href}>
                  <span>{workspaceSwitch.label}</span>
                  <ArrowIcon />
                </a>
              )}
              <button
                type="button"
                className="gts-drawer-link is-danger"
                onClick={() => {
                  setDrawerOpen(false);
                  void onSignOut();
                }}
              >
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
