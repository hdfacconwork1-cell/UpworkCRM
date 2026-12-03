import {
  BarChart3,
  Briefcase,
  ClipboardList,
  ClipboardCheck,
  FileText,
  FolderKanban,
  History,
  LayoutDashboard,
  ListTodo,
  Settings,
  Shield,
  UserCircle2,
  Users,
  UserSquare2,
  Wallet,
  Receipt,
  type LucideIcon,
} from "lucide-react";
import type { Capability, Role } from "@/convex/lib/permissions";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  cap?: Capability; // hidden when the user lacks this capability
  roles?: Role[]; // and, if set, unless the user holds one of these roles
  screenId: string;
  phase: number; // build phase (SRS §10) in which the screen goes live
};

export type NavSection = { title: string; items: NavItem[] };

export const NAV: NavSection[] = [
  {
    title: "Overview",
    items: [
      { href: "/overview", label: "Agency Overview", icon: LayoutDashboard, cap: "reports.read", screenId: "PAGE-AGENCY-OVERVIEW-01", phase: 5 },
      { href: "/workspace", label: "My Work Queue", icon: ListTodo, cap: "leads.write", screenId: "PAGE-BIDDER-WORKSPACE-01", phase: 2 },
    ],
  },
  {
    title: "Sales",
    items: [
      { href: "/bids", label: "Bids", icon: FileText, cap: "bids.read", screenId: "PAGE-BID-LIST-01", phase: 2 },
      { href: "/leads", label: "Leads", icon: ClipboardList, cap: "leads.read", screenId: "PAGE-LEAD-LIST-01", phase: 2 },
      { href: "/clients", label: "Clients", icon: Briefcase, cap: "clients.read", screenId: "PAGE-CLIENT-LIST-01", phase: 3 },
    ],
  },
  {
    title: "Delivery",
    items: [
      { href: "/pm", label: "PM Workspace", icon: ClipboardCheck, cap: "projects.read", roles: ["owner", "buh", "admin", "pm", "production_lead"], screenId: "PAGE-PM-WORKSPACE-01", phase: 6 },
      { href: "/projects", label: "Projects", icon: FolderKanban, cap: "projects.read", screenId: "PAGE-PROJECT-LIST-01", phase: 3 },
    ],
  },
  {
    title: "Finance",
    items: [
      { href: "/finance", label: "Financial Dashboard", icon: Wallet, cap: "finance.read", screenId: "PAGE-FINANCE-DASHBOARD-01", phase: 4 },
      { href: "/finance/transactions", label: "Transactions & Expenses", icon: Receipt, cap: "finance.read", screenId: "PAGE-FINANCE-TRANSACTIONS-01", phase: 4 },
    ],
  },
  {
    title: "Reports",
    items: [
      { href: "/reports/bidders", label: "Bidder Performance", icon: BarChart3, cap: "reports.read", screenId: "PAGE-BIDDER-DASHBOARD-01", phase: 5 },
    ],
  },
  {
    title: "Administration",
    items: [
      { href: "/team", label: "Users & Team", icon: Users, screenId: "PAGE-TEAM-USERS-01", phase: 1 },
      { href: "/profiles", label: "Profile Assignments", icon: UserSquare2, screenId: "PAGE-UPWORK-PROFILES-01", phase: 1 },
      { href: "/permissions", label: "Roles & Permissions", icon: Shield, screenId: "PAGE-ACCESS-PERMISSIONS-01", phase: 1 },
      { href: "/audit", label: "Audit & Imports", icon: History, cap: "audit.read", screenId: "PAGE-SECURITY-AUDIT-01", phase: 1 },
      { href: "/settings", label: "System Settings", icon: Settings, cap: "settings.manage", screenId: "PAGE-SETTINGS-INTEGRATIONS-01", phase: 6 },
      { href: "/account", label: "My Account", icon: UserCircle2, screenId: "PAGE-ACCOUNT-SECURITY-01", phase: 1 },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV.flatMap((s) => s.items);
