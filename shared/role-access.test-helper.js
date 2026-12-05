// Test helper: the permissions a pre-split access object has after the
// 20261204222228_granular_permissions migration, derived from its stored
// permissions and role ids exactly as the migration grants them.
export function migratedPermissions(permissions = [], roles = []) {
	const has = new Set(permissions);
	const ids = new Set(roles.map((role) => (typeof role === 'string' ? role : role.id)));
	const out = new Set(permissions);
	const add = (...list) => { for (const id of list) out.add(id); };
	if (has.has('work')) add('chats.use', 'mail.use', 'tickets.use');
	if (has.has('users.manage')) add('mail.manage', 'tickets.manage');
	if (has.has('work') && ids.has('admin')) add('chats.manage', 'chats.quality', 'mail.folders.manage', 'team.notices');
	if (has.has('work') && ids.has('qc')) add('chats.quality', 'team.notices');
	// 20261205213000_mail_folder_order: QC arranges the mail menu too.
	if (ids.has('qc')) add('mail.folders.manage');
	// Creator used to manage folders and notices by role name; chat powers
	// still need the creator-only technical permission, as before.
	if (ids.has('creator')) add('mail.folders.manage', 'team.notices', ...(has.has('technical') ? ['chats.manage', 'chats.quality'] : []));
	return [...out];
}

/** Makes `access.permissions` follow later changes to `access.roles` in a test. */
const wrapped = new WeakSet();
export function withMigratedPermissions(access) {
	if (!access || wrapped.has(access)) return access;
	wrapped.add(access);
	let stored = access.permissions ?? [];
	Object.defineProperty(access, 'permissions', {
		enumerable: true,
		configurable: true,
		get() { return migratedPermissions(stored, this.roles ?? []); },
		set(value) { stored = value; },
	});
	return access;
}
