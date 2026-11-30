import { config, db } from "./supabase-rest.ts";

export async function requireMfa(
	user: { id: string; sessionId: string; aal?: string },
	env: NodeJS.ProcessEnv,
) {
	const state = await db<{ status: string; mfaEnabled?: boolean }>(
		config(env),
		"rpc/supportos_mfa_session_state",
		{ subject: user.id, sid: user.sessionId },
	);
	if (state?.status === "invalid_session")
		throw Object.assign(new Error("Сессия завершена. Войдите снова."), {
			status: 401,
		});
	// A stale AAL1 token never inherits a later verification from the same session.
	if (
		state?.status !== "approved" ||
		(state.mfaEnabled !== false && user.aal !== "aal2")
	)
		throw Object.assign(
			new Error("Подтвердите вход через Google Authenticator"),
			{
				status: 403,
				code: "mfa_required",
			},
		);
	const mfaEnabled = state.mfaEnabled !== false;
	Object.assign(user, { mfaEnabled });
}
