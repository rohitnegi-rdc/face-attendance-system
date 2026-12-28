// The kinds of login on the admin Users page (src/lib/server/users.ts), shared with the page.
export type UserKind =
	'admin' | 'vendor' | 'pump' | 'plant-manager' | 'monitor' | 'business-manager' | 'business-head';

export const KIND_LABEL: Record<UserKind, string> = {
	admin: 'Admin',
	vendor: 'Vendor',
	pump: 'Pump',
	'plant-manager': 'Plant manager',
	monitor: 'Monitor',
	'business-manager': 'Business manager',
	'business-head': 'Business head'
};
export const KINDS = Object.keys(KIND_LABEL) as UserKind[];

// The most rows one page shows; a filter or search narrows the rest.
export const USERS_LIMIT = 500;
