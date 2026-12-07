export const BRAND = {
  name: 'Heabron CoopScore',
  shortName: 'CoopScore',
  tagline: 'Cooperative credit. Done right.',
  /*
   * Served from this app's own public/ folder, not a third-party host.
   *
   * The file supplied was 1280x1280 with the artwork filling 52% of the
   * width and 25% of the height. Every slot below sizes the logo by
   * HEIGHT and lets the width follow, so that padding was not free: in a
   * 44px-tall header the artwork came out 23px wide. These are trimmed to
   * the artwork and have transparent backgrounds, so they fill the box
   * they are given and sit on any surface.
   */
  logoUrl: '/logo.png',
  /** The burst on its own, for square slots — favicon, app icon, avatars. */
  markUrl: '/logo-mark.png',
  supportEmail: 'info@heabron.com',
  website: 'https://www.heabron.com',
  primary: '#2C6B47',
  accent: '#E0A82E',
};

/**
 * The admin sidebar, grouped.
 *
 * It was a flat list of seventeen links in no particular order — Benchmarks
 * between Partners and Wallets, Yield Verification between Credit Scoring and
 * Financing. Seventeen equal-weight items is a list you read every time
 * instead of a map you learn, and nothing in it said which items belonged
 * together.
 *
 * The groups follow the work rather than the data model: who are we taking
 * on, what are they worth, what have we lent, who are we lending with, and
 * what has to be answered for. An administrator looking for Repayments goes
 * to Financing without reading the other fourteen.
 *
 * Settings is deliberately absent — it belongs to the account, and it lives
 * in the account menu where every other product keeps it.
 */
export const NAV_ADMIN = [
  {
    items: [{ to: '/admin', label: 'Dashboard', icon: 'LayoutDashboard', end: true }],
  },
  {
    group: 'Onboarding',
    items: [
      { to: '/admin/applications', label: 'Applications', icon: 'FileCheck' },
      { to: '/admin/agents', label: 'Field agents', icon: 'UserCheck' },
      { to: '/admin/cooperatives', label: 'Cooperatives', icon: 'Users' },
      { to: '/admin/farmers', label: 'Farmers', icon: 'Sprout' },
    ],
  },
  {
    group: 'Credit',
    items: [
      { to: '/admin/credit', label: 'Credit scoring', icon: 'Gauge' },
      // Beside credit scoring because that is what it feeds: the production
      // half of the score is built from verified actual yield.
      { to: '/admin/productions', label: 'Yield verification', icon: 'Leaf' },
      { to: '/admin/benchmarks', label: 'Yield benchmarks', icon: 'BarChart3' },
      { to: '/admin/loan-limits', label: 'Loan limits', icon: 'SlidersHorizontal' },
    ],
  },
  {
    group: 'Financing',
    items: [
      { to: '/admin/financing', label: 'Requests', icon: 'Banknote' },
      { to: '/admin/repayments', label: 'Repayments', icon: 'Receipt' },
      { to: '/admin/deliveries', label: 'Deliveries', icon: 'Truck' },
      { to: '/admin/wallets', label: 'Wallets & settlements', icon: 'Wallet' },
    ],
  },
  {
    group: 'Partners',
    items: [
      { to: '/admin/partners', label: 'Organisations', icon: 'Building2' },
      { to: '/admin/data-requests', label: 'Data requests', icon: 'KeyRound' },
    ],
  },
  {
    // Its own group rather than an item under Partners: a researcher is
    // not a counterparty, buys aggregates by the record, and is reviewed
    // on entirely different evidence.
    group: 'Research',
    items: [{ to: '/admin/research', label: 'Researchers', icon: 'Microscope' }],
  },
  {
    group: 'Governance',
    items: [
      { to: '/admin/change-requests', label: 'Change requests', icon: 'GitPullRequest' },
      { to: '/admin/duplicates', label: 'Duplicate flags', icon: 'Copy' },
      { to: '/admin/consent', label: 'Data consent', icon: 'FileSignature' },
      { to: '/admin/activity', label: 'Audit log', icon: 'History' },
    ],
  },
];

/**
 * The partner sidebar depends on what kind of organisation is signed in.
 *
 * A lender, an insurer, a seed supplier and a grain buyer were all shown the
 * same seven links, because every partner user held the same role. They do
 * not do the same work: a supplier has no portfolio and an insurer does not
 * disburse. The organisation type now chooses the menu.
 *
 * Two entries are common to all four and sit at the top, because they are
 * the same job in every case: see what you have been given access to, and
 * ask for more.
 */
/**
 * Who inside the organisation sees each link.
 *
 * `roles` on an item is the list of organisation roles it belongs to; an item
 * with no `roles` belongs to everyone. The same lists guard the routes in
 * App.jsx and the endpoints in the API — three layers that have to agree, so
 * they are all derived from ORG_ACCESS below rather than written out again.
 *
 * The division follows the job, not seniority: a finance officer tracks money
 * out and money back and has no business answering a credit application, an
 * analyst reads records and writes nothing, and only the organisation's own
 * admin edits its registered identity.
 */
export const ORG_ROLES = ['org_admin', 'decision', 'analyst', 'finance_officer'];

export const ORG_ROLE_LABELS = {
  org_admin: 'Organisation admin',
  decision: 'Decision maker',
  analyst: 'Analyst',
  finance_officer: 'Finance officer',
};

/** Every role; written out so the lists below read the same way. */
const ALL = ORG_ROLES;
const DECIDE = ['org_admin', 'decision'];
const MONEY = ['org_admin', 'decision', 'finance_officer'];
const ADMIN = ['org_admin'];

/**
 * Route → the roles that may open it. The single source for both the sidebar
 * and the route guards. A path absent from here is open to any member.
 */
export const ORG_ACCESS = {
  // Reading an application is assessment work, so an analyst may open it.
  // ANSWERING one is the thing that is gated — see ORG_ACTIONS.
  '/partner/portfolio': MONEY,
  '/partner/data-requests': DECIDE,
  '/partner/organisation': ADMIN,
};

/**
 * Actions inside a page, as opposed to whole pages.
 *
 * An analyst opens a financing application and reads every figure on it; the
 * two buttons at the bottom are not theirs. Gating the page instead would be
 * the easier change and the wrong one — it would take away the work they are
 * employed to do in order to withhold the one thing they must not click.
 */
export const ORG_ACTIONS = {
  decideFinancing: DECIDE,
  requestData: DECIDE,
  editOrganisation: ADMIN,
};

/** May this organisation role take this action? */
export function orgRoleCan(orgRole, action) {
  const allowed = ORG_ACTIONS[action];
  if (!allowed) return true;
  return allowed.includes(orgRole || 'org_admin');
}

/** May this organisation role open this path? */
export function orgRoleAllows(orgRole, path) {
  const allowed = ORG_ACCESS[path];
  if (!allowed) return true;
  // A membership created before organisation roles existed has none. Treating
  // it as the admin keeps those accounts working; locking them out of their
  // own organisation on deploy day would not be shipping a feature.
  return allowed.includes(orgRole || 'org_admin');
}

const PARTNER_COMMON = [
  { to: '/partner', label: 'Dashboard', icon: 'LayoutDashboard', end: true },
  { to: '/partner/data-requests', label: 'Data access', icon: 'KeyRound', roles: DECIDE },
];

const PARTNER_RECORDS = [
  { to: '/partner/farmers', label: 'Farmers', icon: 'Sprout' },
  { to: '/partner/cooperatives', label: 'Cooperatives', icon: 'Users' },
];

const PARTNER_BY_TYPE = {
  financial_institution: [
    { group: 'Lending', items: [
      { to: '/partner/financing', label: 'Applications', icon: 'Banknote' },
      { to: '/partner/portfolio', label: 'Portfolio', icon: 'PieChart', roles: MONEY },
      { to: '/partner/watchlist', label: 'Risk watchlist', icon: 'AlertTriangle', roles: ALL },
    ] },
    { group: 'Records', items: [...PARTNER_RECORDS, { to: '/partner/search', label: 'Search', icon: 'Search' }] },
  ],

  insurance: [
    { group: 'Cover', items: [
      { to: '/partner/policies', label: 'Policies', icon: 'ShieldCheck' },
      { to: '/partner/claims', label: 'Claims', icon: 'FileWarning' },
    ] },
    { group: 'Records', items: PARTNER_RECORDS },
  ],

  supplier: [
    { group: 'Supply', items: [
      { to: '/partner/catalogue', label: 'Catalogue', icon: 'Package' },
      { to: '/partner/orders', label: 'Orders', icon: 'ClipboardList' },
    ] },
    { group: 'Records', items: PARTNER_RECORDS },
  ],

  processor: [
    { group: 'Offtake', items: [
      // First, because the order is the thing the other two hang off:
      // write the order, weigh in against it, pay against it.
      { to: '/partner/lpos', label: 'Purchase orders', icon: 'FileText' },
      { to: '/partner/intake', label: 'Intake', icon: 'Truck' },
      { to: '/partner/batches', label: 'Batches', icon: 'Boxes' },
    ] },
    { group: 'Records', items: PARTNER_RECORDS },
  ],
};

const PARTNER_ORGANISATION = {
  group: 'Organisation',
  items: [
    { to: '/partner/team', label: 'Team', icon: 'Users2' },
    { to: '/partner/organisation', label: 'Organisation profile', icon: 'Building2', roles: ADMIN },
  ],
};

/**
 * The menu for one person in one partner organisation.
 *
 * The type chooses the sections, the role chooses which items in them survive
 * — and a section whose every item was filtered out is dropped rather than
 * left as an empty heading.
 *
 * Falls back to the lender menu when the type is not set. Organisations
 * created before partner types existed have no `org_type`, and showing them
 * an empty sidebar would be a worse answer than showing them the menu they
 * have been using all along.
 */
export function partnerNav(orgType, orgRole) {
  const role = orgRole || 'org_admin';
  const sections = PARTNER_BY_TYPE[orgType] || PARTNER_BY_TYPE.financial_institution;

  return [{ items: PARTNER_COMMON }, ...sections, PARTNER_ORGANISATION]
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !item.roles || item.roles.includes(role)),
    }))
    .filter((section) => section.items.length > 0);
}

/**
 * The researcher sidebar.
 *
 * Two shapes, not one with things greyed out. Before approval there is a
 * single thing a researcher can do, and a nav listing six items that all
 * answer 403 teaches them nothing except that the product is broken.
 */
export function researcherNav(approved) {
  if (!approved) {
    return [
      {
        items: [
          { to: '/researcher/application', label: 'Your application', icon: 'FileCheck', end: true },
          // Reachable before approval on purpose: the decision on the
          // application arrives here, so hiding it would hide the one
          // thing a waiting researcher is waiting for.
          { to: '/researcher/notifications', label: 'Notifications', icon: 'Bell' },
        ],
      },
    ];
  }

  return [
    { items: [{ to: '/researcher', label: 'Dashboard', icon: 'LayoutDashboard', end: true }] },
    {
      group: 'Data',
      items: [
        { to: '/researcher/catalogue', label: 'Catalogue', icon: 'Database' },
        { to: '/researcher/access-requests', label: 'Access requests', icon: 'FileCheck' },
        { to: '/researcher/query', label: 'Query builder', icon: 'FileSearch' },
      ],
    },
    {
      group: 'Your work',
      items: [
        { to: '/researcher/projects', label: 'Projects', icon: 'FolderOpen' },
        { to: '/researcher/billing', label: 'Queries and billing', icon: 'Receipt' },
      ],
    },
    {
      group: 'Account',
      items: [
        { to: '/researcher/exports', label: 'Downloads', icon: 'Download' },
        { to: '/researcher/notifications', label: 'Notifications', icon: 'Bell' },
        { to: '/researcher/profile', label: 'Profile and support', icon: 'UserCheck' },
        { to: '/researcher/terms', label: 'Research terms', icon: 'BookOpen' },
      ],
    },
  ];
}

/**
 * Where each audience's notifications live.
 *
 * The shell, the bell and the notifications page all need this, and it
 * used to be written as `audience === 'admin' ? '/admin' : '/partner'` in
 * two files — which silently sent a researcher's bell to the partner API
 * and showed them an empty list rather than an error. One mapping, and an
 * audience nobody has wired up yet gets `null` instead of somebody else's
 * inbox.
 */
const NOTIFICATION_BASES = {
  admin: '/admin',
  partner: '/partner',
  researcher: '/researcher',
};

export function notificationsBase(audience) {
  return NOTIFICATION_BASES[audience] || null;
}

/** What each partner type's decision-maker is called in their own trade. */
export const PARTNER_TYPE_LABELS = {
  financial_institution: 'Financial institution',
  insurance: 'Insurance',
  supplier: 'Input supplier',
  processor: 'Processor / aggregator',
};

export const DECISION_ROLE_LABELS = {
  financial_institution: 'Credit officer',
  insurance: 'Underwriter',
  supplier: 'Procurement officer',
  processor: 'Buyer',
};
