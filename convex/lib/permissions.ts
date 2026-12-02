// Role → capability map (SRS §3.2 baseline). Enforced server-side in every function.
// The UI uses the same map only to hide controls; hiding is never the protection.

export type Role =
  | "owner"
  | "buh"
  | "admin"
  | "bidder"
  | "pm"
  | "production_lead"
  | "editor"
  | "finance";

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  buh: "Business Unit Head",
  admin: "System Admin",
  bidder: "Bidder / Seller",
  pm: "Project Manager",
  production_lead: "Production Lead",
  editor: "Editor",
  finance: "Finance Manager",
};

export const ALL_ROLES = Object.keys(ROLE_LABELS) as Role[];

export const CAPABILITIES = [
  "bids.read",
  "bids.write",
  "leads.read",
  "leads.write",
  "clients.read",
  "clients.write",
  "projects.read",
  "projects.write",
  "finance.read",
  "finance.write",
  "reports.read",
  "team.manage",
  "profiles.manage",
  "settings.manage",
  "audit.read",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export const CAPABILITY_LABELS: Record<Capability, string> = {
  "bids.read": "View bids",
  "bids.write": "Create & update bids",
  "leads.read": "View leads & follow-ups",
  "leads.write": "Create & update leads",
  "clients.read": "View clients & contracts",
  "clients.write": "Create & update clients, contracts",
  "projects.read": "View projects & deliverables",
  "projects.write": "Update production work",
  "finance.read": "View verified finance",
  "finance.write": "Record & verify financial events",
  "reports.read": "View dashboards & reports",
  "team.manage": "Manage users & PINs",
  "profiles.manage": "Manage Upwork profile assignments",
  "settings.manage": "Change system settings",
  "audit.read": "View audit trail",
};

const ROLE_CAPABILITIES: Record<Role, readonly Capability[]> = {
  owner: CAPABILITIES,
  buh: [
    "bids.read",
    "bids.write",
    "leads.read",
    "leads.write",
    "clients.read",
    "clients.write",
    "projects.read",
    "projects.write",
    "finance.read",
    "reports.read",
    "profiles.manage",
    "audit.read",
  ],
  admin: [
    "bids.read",
    "leads.read",
    "clients.read",
    "projects.read",
    "team.manage",
    "profiles.manage",
    "settings.manage",
    "audit.read",
  ],
  bidder: [
    "bids.read",
    "bids.write",
    "leads.read",
    "leads.write",
    "clients.read",
    "clients.write",
    "reports.read",
  ],
  pm: [
    "leads.read",
    "clients.read",
    "clients.write",
    "projects.read",
    "projects.write",
    "reports.read",
  ],
  production_lead: ["projects.read", "projects.write"],
  editor: ["projects.read", "projects.write"],
  finance: [
    "bids.read",
    "leads.read",
    "clients.read",
    "finance.read",
    "finance.write",
    "reports.read",
    "audit.read",
  ],
};

export function capabilitiesFor(roles: readonly Role[]): Set<Capability> {
  const caps = new Set<Capability>();
  for (const role of roles) {
    for (const cap of ROLE_CAPABILITIES[role]) caps.add(cap);
  }
  return caps;
}

export function roleHas(role: Role, cap: Capability): boolean {
  return ROLE_CAPABILITIES[role].includes(cap);
}

// Roles that see every Upwork profile. Everyone else is limited to profiles
// they are currently assigned to (bidder, PM or backup).
export const AGENCY_WIDE_ROLES: readonly Role[] = ["owner", "buh", "admin", "finance"];
