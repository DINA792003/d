"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import {
  CRM_HIDDEN_SIDEBAR_OBJECT_NAMES,
  CRM_SIDEBAR_ITEMS,
  CRM_SIDEBAR_OBJECT_NAMES,
} from "@dct-crm/shared";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useAuth } from "@/contexts/auth-context";
import { objectDefinitionApi } from "@/lib/api";
import {
  LayoutDashboard,
  Home,
  UserPlus,
  CalendarCheck,
  Building2,
  MapPin,
  FolderKanban,
  Building,
  BarChart3,
  Settings,
  Clock,
  ShieldCheck,
  IndianRupee,
  Database,
  X,
} from "lucide-react";

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  sidebarId?: string;
}

interface NavigationObject {
  name: string;
  pluralLabel: string;
  isAvailableInNavigation: boolean;
  approvalDataSource?: string | null;
}

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

function AppLauncherIcon() {
  return (
    <span className="box-border flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border-[1.5px] border-solid border-white bg-transparent">
      <svg width="19" height="19" viewBox="0 0 19 19" aria-hidden="true">
        {Array.from({ length: 9 }, (_, index) => (
          <rect key={index} x={(index % 3) * 7} y={Math.floor(index / 3) * 7} width="5" height="5" rx="1.8" fill="#ffffff" />
        ))}
      </svg>
    </span>
  );
}

export function getNavigationByProfile(
  profileName: string | undefined,
  roles: string[],
  hasEffectivePermission: (perm: string) => boolean,
  isSuperAdmin: boolean,
  isAdmin: boolean,
  sidebarAccess?: string[] | null,
  navigationObjects: NavigationObject[] = [],
): NavItem[] {
  void roles;

  const nav: NavItem[] = [{ title: "Home", href: "/home", icon: Home }];
  const builtInObjectNames = new Set<string>(CRM_SIDEBAR_OBJECT_NAMES);
  const hiddenObjectNames = new Set<string>(CRM_HIDDEN_SIDEBAR_OBJECT_NAMES.map((name) => name.toLowerCase()));
  const addNavigationObjects = () => {
    for (const object of navigationObjects) {
      if (
        !object.isAvailableInNavigation
        || builtInObjectNames.has(object.name)
        || hiddenObjectNames.has(object.name.toLowerCase())
        || (object.name.toLowerCase() === "mis" && object.approvalDataSource === "MIS")
        || (object.name.toLowerCase() === "finance" && object.approvalDataSource === "FINANCE")
      ) continue;
      const permissionName = `${object.name.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase()}_READ`;
      if (!isSuperAdmin && !hasEffectivePermission(permissionName)) continue;
      nav.push({
        title: object.pluralLabel,
        href: `/objects/${encodeURIComponent(object.name)}`,
        icon: Database,
        sidebarId: `object:${object.name}`,
      });
    }
  };
  if (isSuperAdmin) {
    nav.push(
      { title: "Companies", href: "/admin/companies", icon: Building2 },
      { title: "Companies API", href: "/admin/companies?view=api", icon: Database },
      { title: "Custom Project Layouts", href: "/admin/custom-project-layouts", icon: MapPin },
      { title: "Platform Dashboard", href: "/platform-reporting", icon: LayoutDashboard },
      { title: "Dashboard Management", href: "/platform-reporting/dashboards", icon: LayoutDashboard },
      { title: "Report Management", href: "/platform-reporting/reports", icon: BarChart3 },
      { title: "Report Builder", href: "/platform-reporting/reports/new", icon: BarChart3 },
      { title: "Object Explorer", href: "/platform-reporting/objects", icon: Database },
      { title: "Tenant Analytics", href: "/platform-reporting/tenants", icon: Building2 },
      { title: "MIS Approval", href: "/mis-approvals", icon: ShieldCheck },
      { title: "Finance Approval", href: "/finance-approvals", icon: IndianRupee },
    );
    addNavigationObjects();
    return nav;
  }

  const normalizedProfileName = profileName?.trim() || "";
  const isCrmProfile = /^crm(?:\s|$)/i.test(normalizedProfileName);
  const canReviewMis = hasEffectivePermission("MIS_APPROVAL_REVIEW");
  const canReviewCancellations = hasEffectivePermission("MIS_CANCELLATION_REVIEW");
  const canReviewFinance = hasEffectivePermission("FINANCE_APPROVAL_REVIEW");

  if (!isCrmProfile && hasEffectivePermission("LEAD_READ")) {
    nav.push({ title: "Leads", href: "/leads", icon: UserPlus });
  }
  if (isCrmProfile || isSuperAdmin || isAdmin) {
    nav.push({ title: "Booking Details", href: "/bookings", icon: CalendarCheck });
  }
  if (hasEffectivePermission("SITE_VISIT_READ")) {
    nav.push({ title: "Site Visits", href: "/site-visits", icon: MapPin });
  }
  if (canReviewMis || canReviewCancellations) {
    nav.push({ title: "MIS Approval", href: "/mis-approvals", icon: ShieldCheck });
  }
  if (canReviewFinance) {
    nav.push({ title: "Finance Approval", href: "/finance-approvals", icon: IndianRupee });
  }
  if (profileName?.toLowerCase() !== "sales" && hasEffectivePermission("PROJECT_READ")) {
    nav.push({ title: "Projects", href: "/projects", icon: FolderKanban });
  }
  if (hasEffectivePermission("UNIT_READ")) {
    nav.push({ title: "Units", href: "/units", icon: Building });
  }
  // Dashboards nav is admin-only. DASHBOARD_READ alone is NOT sufficient — every
  // profile holds it because the home page API (homepages.ts) requires it.
  if ((isSuperAdmin || isAdmin) && (isSuperAdmin || hasEffectivePermission("DASHBOARD_READ"))) {
    nav.push({ title: "Dashboards", href: "/dashboards", icon: LayoutDashboard });
  }
  if (isSuperAdmin || hasEffectivePermission("REPORT_VIEW") || hasEffectivePermission("REPORT_READ")) {
    nav.push({ title: "Reports", href: "/reports", icon: BarChart3 });
  }
  if (hasEffectivePermission("FOLLOW_UP_READ")) {
    nav.push({ title: "Follow-ups", href: "/follow-ups", icon: Clock });
  }

  if (isSuperAdmin || isAdmin) {
    nav.push({ title: "Setup", href: "/setup", icon: Settings });
  }

  addNavigationObjects();

  const pinnedApprovalSidebarIds = new Set<string>();
  if (canReviewMis || canReviewCancellations) pinnedApprovalSidebarIds.add("mis-approvals");
  if (canReviewFinance) pinnedApprovalSidebarIds.add("finance-approvals");
  if (!sidebarAccess) return nav;
  const allowedItems = new Set(sidebarAccess);
  return nav.filter((item) => {
    const sidebarItem = CRM_SIDEBAR_ITEMS.find((candidate) => candidate.href === item.href);
    const accessId = sidebarItem?.id || item.sidebarId;
    return !accessId || allowedItems.has(accessId) || accessId === "home" || pinnedApprovalSidebarIds.has(accessId);
  });
}

export function Sidebar({ isOpen, onClose }: SidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view = searchParams.get("view");
  const { profile, roles, hasEffectivePermission, isSuperAdmin, isAdmin, tenant } = useAuth();
  const [desktopExpanded, setDesktopExpanded] = React.useState(false);
  const [navigationObjects, setNavigationObjects] = React.useState<NavigationObject[]>([]);
  const [tooltip, setTooltip] = React.useState<{ title: string; left: number; top: number } | null>(null);
  const tooltipId = React.useId();

  React.useEffect(() => {
    const hideTooltip = () => setTooltip(null);
    window.addEventListener("resize", hideTooltip);
    window.addEventListener("scroll", hideTooltip, true);
    return () => {
      window.removeEventListener("resize", hideTooltip);
      window.removeEventListener("scroll", hideTooltip, true);
    };
  }, []);

  React.useEffect(() => {
    if (!tenant?.id) {
      setNavigationObjects([]);
      return;
    }

    setNavigationObjects([]);
    let active = true;
    objectDefinitionApi.list()
      .then((response) => {
        if (active) {
          setNavigationObjects((response.data.data || []).filter(
            (object: NavigationObject) => object.isAvailableInNavigation,
          ));
        }
      })
      .catch((error) => {
        console.error("Unable to load database navigation objects", error);
        if (active) setNavigationObjects([]);
      });

    return () => {
      active = false;
    };
  }, [tenant?.id]);

  const navigation = getNavigationByProfile(
    profile?.name,
    roles,
    hasEffectivePermission,
    isSuperAdmin,
    isAdmin,
    profile?.sidebarAccess,
    navigationObjects,
  );

  const isActive = (href: string) => {
    const [path, query] = href.split("?");
    if (path === "/mis-approvals" && /^\/objects\/mis(?:\/|$)/i.test(pathname)) return true;
    if (path === "/finance-approvals" && /^\/objects\/finance(?:\/|$)/i.test(pathname)) return true;
    const matchesPath = path === "/platform-reporting"
      ? pathname === path
      : path === "/platform-reporting/reports"
        ? pathname === path || (/^\/platform-reporting\/reports\/[^/]+$/.test(pathname) && !pathname.endsWith("/new"))
        : pathname === path || pathname.startsWith(path + "/");
    if (!matchesPath) return false;
    if (query) return new URLSearchParams(query).get("view") === view;
    return !(path === "/admin/companies" && view === "api");
  };

  const handleNavigationClick = () => {
    setTooltip(null);
    setDesktopExpanded(false);
    onClose();
  };

  const companyName = isSuperAdmin ? "CRM" : tenant?.name || "CRM";
  const setupItem = navigation.find((item) => item.href === "/setup");
  const mainNavigation = navigation.filter((item) => item.href !== "/setup");

  const showTooltip = (item: NavItem, element: HTMLElement) => {
    if (desktopExpanded || !window.matchMedia("(min-width: 1024px)").matches) return;
    const rect = element.getBoundingClientRect();
    setTooltip({ title: item.title, left: rect.right + 8, top: Math.max(20, Math.min(window.innerHeight - 20, rect.top + rect.height / 2)) });
  };

  const renderNavigationItem = (item: NavItem) => {
    const active = isActive(item.href);
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          onClick={handleNavigationClick}
          onMouseEnter={(event) => showTooltip(item, event.currentTarget)}
          onMouseLeave={(event) => {
            if (document.activeElement !== event.currentTarget) setTooltip(null);
          }}
          onFocus={(event) => showTooltip(item, event.currentTarget)}
          onBlur={() => setTooltip(null)}
          aria-label={item.title}
          aria-describedby={tooltip?.title === item.title ? tooltipId : undefined}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex h-12 w-full min-w-0 items-center gap-3 rounded-xl px-2 text-sm font-medium text-white transition-[background-color,transform,box-shadow] duration-[180ms] motion-safe:hover:translate-x-0.5 motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white lg:w-12 lg:justify-center lg:group-data-[expanded=true]/sidebar:w-full lg:group-data-[expanded=true]/sidebar:justify-start",
            active
              ? "bg-white/[0.22] font-bold shadow-[inset_0_0_0_1px_rgba(255,255,255,.5)] hover:bg-white/[0.22]"
              : "hover:bg-white/[0.14]",
          )}
        >
          <span
            aria-hidden="true"
            className="box-border flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border-[1.5px] border-solid border-white bg-transparent text-white"
          >
            <item.icon className="h-[18px] w-[18px]" />
          </span>
          <span className="min-w-0 flex-1 truncate lg:hidden lg:group-data-[expanded=true]/sidebar:block">{item.title}</span>
        </Link>
      </li>
    );
  };

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/80 lg:hidden"
          onClick={onClose}
        />
      )}
      <aside
        data-dashboard-sidebar
        data-expanded={desktopExpanded}
        className={cn(
          `group/sidebar fixed inset-y-0 left-0 z-50 flex w-[248px] max-w-[85vw] flex-col overflow-hidden bg-[linear-gradient(180deg,#4a8db6_0%,#3a78a5_45%,#285c8d_100%)] p-3 text-white shadow-xl transition-[width,transform] duration-300 ease-in-out motion-reduce:transition-none ${desktopExpanded ? "lg:w-[248px]" : "lg:w-[72px]"} lg:translate-x-0`,
          isOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="relative z-10 flex h-12 shrink-0 items-center justify-between lg:justify-center lg:group-data-[expanded=true]/sidebar:justify-between">
          <Link href="/home" onClick={handleNavigationClick} aria-label={`${companyName} home`} className="flex min-w-0 items-center gap-3 px-2 lg:hidden">
            <AppLauncherIcon />
            <span className="min-w-0 truncate text-sm font-semibold text-white">{companyName}</span>
          </Link>
          <div className="hidden min-w-0 items-center gap-1 lg:flex">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setTooltip(null);
                setDesktopExpanded((expanded) => !expanded);
              }}
              aria-label={desktopExpanded ? "Close navigation list" : "Open navigation list"}
              aria-expanded={desktopExpanded}
              aria-controls="dashboard-navigation"
              title={desktopExpanded ? "Close navigation" : "Open navigation"}
              className="h-12 w-12 shrink-0 text-white hover:bg-white/15 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <AppLauncherIcon />
            </Button>
            <Link href="/home" onClick={handleNavigationClick} aria-label={`${companyName} home`} className="hidden min-w-0 truncate text-sm font-semibold text-white lg:group-data-[expanded=true]/sidebar:block">
              {companyName}
            </Link>
          </div>
          <Button variant="ghost" size="icon" onClick={() => setDesktopExpanded(false)} aria-label="Collapse sidebar" className="hidden shrink-0 text-white hover:bg-white/15 hover:text-white lg:group-data-[expanded=true]/sidebar:inline-flex">
            <X className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close navigation menu" className="text-white hover:bg-white/15 hover:text-white lg:hidden">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <nav id="dashboard-navigation" aria-label="Main navigation" className="relative z-10 mt-0.5 flex min-h-0 flex-1 flex-col">
          <ScrollArea className="-mx-1 min-h-0 flex-1">
            <ul className="space-y-0.5 px-1 py-1">{mainNavigation.map(renderNavigationItem)}</ul>
          </ScrollArea>
          {setupItem && <ul className="-mx-1 px-1 pt-0.5">{renderNavigationItem(setupItem)}</ul>}
        </nav>
      </aside>
      {tooltip && !desktopExpanded && createPortal(
        <div id={tooltipId} role="tooltip" className="pointer-events-none fixed z-[100] max-w-[calc(100vw-6rem)] -translate-y-1/2 rounded-md bg-[#10273f] px-2 py-1 text-xs text-white shadow-lg" style={{ left: tooltip.left, top: tooltip.top }}>
          {tooltip.title}
        </div>,
        document.body,
      )}
    </>
  );
}