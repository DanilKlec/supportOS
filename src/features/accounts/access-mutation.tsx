import { useActionToast } from "#/shared/hooks/useActionToast";
import { useState } from "react";
import { Button } from "@/components/ui";
import type {
	CriticalProof,
	CriticalRequest,
} from "@/services/critical-confirmation.service";
import { t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { accessApi } from "./access-api";
import type {
	AccessMutationResponse,
	ManagedRole,
	Overrides,
	Permission,
} from "./account-types";
import { CriticalConfirmationModal } from "./CriticalConfirmationModal";

type Change = {
	action: string;
	payload?: {
		permissions?: string[];
		roles?: string[];
		status?: string;
		overrides?: Overrides;
	};
};

/** The user or role being changed, for the summary shown before saving. */
export type AccessSubject = {
	user?: {
		email: string;
		status: string;
		roles: string[];
		overrides?: Overrides;
	} | null;
	role?: ManagedRole | null;
};

export const ACCESS_ACTIONS = ["user.update", "role.save", "role.delete"];

/** Role permissions plus individual grants, minus individual denials. */
export function effectivePermissions(
	roles: ManagedRole[],
	selected: string[],
	overrides?: Overrides,
) {
	const base = new Set(
		roles.filter((r) => selected.includes(r.id)).flatMap((r) => r.permissions),
	);
	for (const id of overrides?.grant ?? []) base.add(id);
	for (const id of overrides?.deny ?? []) base.delete(id);
	return [...base];
}

function successMessage(action: string, result: AccessMutationResponse) {
	if (result.invited)
		return t("Приглашение отправлено на почту.{value}", {
			value: result.warning ? ` ${result.warning}` : "",
		});
	if (result.warning) return result.warning;
	if (result.invited === false) return t("Не удалось отправить приглашение.");
	return action === "user.delete"
		? t("Аккаунт удалён")
		: action === "user.password"
			? t("Пароль изменён. Сессии сотрудника завершены.")
			: action === "user.mfa.reset"
				? t("2FA отключена. Сессии сотрудника завершены.")
				: action === "user.sessions.revoke"
					? t("Все сессии сотрудника завершены.")
					: t("Изменения сохранены");
}

/**
 * One flow for every access change: a summary of what changes, then the
 * server request, then a Google Authenticator check when the server asks.
 */
export function useAccessMutation({
	roles,
	permissions,
	subject,
	onDone,
}: {
	roles: ManagedRole[];
	permissions: Permission[];
	subject: AccessSubject;
	onDone: (action: string, result: AccessMutationResponse) => void;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const notify = useActionToast();
	const [critical, setCritical] = useState<{
		body: unknown;
		request: CriticalRequest;
	} | null>(null);
	const [confirmation, setConfirmation] = useState<{
		body: unknown;
		diff: string[];
	} | null>(null);

	const summary = (change: Change) => {
		const user = subject.user;
		const previous =
			change.action === "user.update"
				? effectivePermissions(roles, user?.roles ?? [], user?.overrides)
				: (subject.role?.permissions ?? []);
		const next =
			change.action === "user.update"
				? effectivePermissions(
						roles,
						change.payload?.roles ?? [],
						change.payload?.overrides ?? user?.overrides,
					)
				: (change.payload?.permissions ?? []);
		const label = (key: string) =>
			permissions.find((p) => p.id === key)?.name ?? key;
		const diff = [...new Set(next.filter((p) => !previous.includes(p)))]
			.map((p) => `+ ${label(p)}`)
			.concat(
				[...new Set(previous.filter((p) => !next.includes(p)))].map(
					(p) => `− ${label(p)}`,
				),
			);
		if (
			change.action === "user.update" &&
			change.payload?.status !== user?.status
		)
			diff.push(
				t("Доступ: {status} → {status2}", {
					status: user?.status,
					status2: change.payload?.status,
				}),
			);
		if (change.action === "role.delete") diff.push(t("Удалить роль"));
		if (!diff.length)
			diff.push(
				change.action === "user.update"
					? t("Сохранить изменения профиля")
					: t("Сохранить параметры роли"),
			);
		return diff;
	};

	const mutate = async (
		body: unknown,
		confirmed = false,
		proof?: CriticalProof,
	): Promise<void> => {
		const change = body as Change;
		if (!confirmed && ACCESS_ACTIONS.includes(change.action)) {
			setConfirmation({ body, diff: summary(change) });
			return;
		}
		setBusy(true);
		setError("");
		try {
			const result = await accessApi(
				"users",
				proof
					? { ...(body as Record<string, unknown>), confirmation: proof }
					: confirmed && ACCESS_ACTIONS.includes(change.action)
						? { ...(body as Record<string, unknown>), confirmed: true }
						: body,
			);
			notify(
				successMessage(change.action, result),
				change.action === "user.invite.resend" && result.invited === false
					? "error"
					: result.warning || result.invited === false
						? "warning"
						: "success",
			);
			setCritical(null);
			onDone(change.action, result);
		} catch (e) {
			if (
				!proof &&
				e instanceof Error &&
				"code" in e &&
				e.code === "critical_confirmation_required"
			) {
				const email = subject.user?.email;
				setCritical({
					body,
					request: {
						action: change.action === "create" ? "user.create" : change.action,
						summary:
							change.action === "user.delete"
								? t("Удалить аккаунт {email}", { email })
								: change.action === "user.password"
									? t("Изменить пароль: {email}", { email })
									: undefined,
						payload: (change.action === "create"
							? body
							: change.payload) as Record<string, unknown>,
					},
				});
				return;
			}
			setError(e instanceof Error ? e.message : t("Ошибка"));
			if (proof) throw e;
		} finally {
			setBusy(false);
		}
	};

	const dialogs = (
		<>
			{critical && (
				<CriticalConfirmationModal
					request={critical.request}
					onClose={() => setCritical(null)}
					onExecute={(proof) => mutate(critical.body, true, proof)}
				/>
			)}
			{confirmation && (
				<BaseModal
					title={t("Подтвердить изменения прав")}
					onClose={() => setConfirmation(null)}
				>
					<ul className="space-y-2">
						{confirmation.diff.map((line) => (
							<li key={line}>{line}</li>
						))}
					</ul>
					<div className="ui-actions items-center mt-4 gap-2">
						<Button
							onClick={() => {
								const pending = confirmation.body;
								setConfirmation(null);
								void mutate(pending, true);
							}}
						>
							{t("Подтвердить изменения")}
						</Button>
						<Button onClick={() => setConfirmation(null)}>{t("Отмена")}</Button>
					</div>
				</BaseModal>
			)}
		</>
	);

	return {
		busy,
		setBusy,
		error,
		setError,
		mutate,
		dialogs,
	};
}
