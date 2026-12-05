/** Address of an employee profile page. */
export const staffProfilePath = (id: string) => `/people/${id}`;

/** Fallback for places without a router: open the profile page. */
export function openStaffProfile(user: { id: string }) {
	window.location.assign(staffProfilePath(user.id));
}
