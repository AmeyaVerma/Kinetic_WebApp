/** Kinetic merged pages: their addresses, titles and tab labels (used by the pages in MergedPages.tsx and by links that open a tab). */
/** Tab keys and labels, kept in one place for the links that open a tab and for the offline test. */
export const KL_MERGED = {
  freeDays: { path: '/free-days', title: 'Free days & M&R', tabs: { dnd: 'Free days & D&D', tracking: 'MNR tracking', repairs: 'M&R repairs' } },
  documents: { path: '/documents', title: 'Documents', tabs: { bl: 'BL & manifest', do: 'DO desk' } },
  approvals: { path: '/approvals', title: 'Approvals', tabs: { approvals: 'Approvals', requests: 'Requests' } },
  people: { path: '/admin/users', title: 'People and Permissions', tabs: { people: 'People and Permissions', hr: 'HR' } },
  master: { path: '/master', title: 'Master data', tabs: { lists: 'Lists', agreements: 'Agency agreements', 'agent-logins': 'Agent logins' } },
} as const
