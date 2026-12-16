import { t } from "@/shared/i18n";
import { authenticatedFetch } from "./authenticated-fetch";

export type BackofficePlayer = {
	id: string | null;
	login: string | null;
	project: string | null;
	currency: string | null;
	registeredAt: string | null;
	lastLoginAt: string | null;
	vipLevel: string | null;
	balance: { real: number | null; bonus: number | null };
	deposits: {
		total: number | null;
		count: number | null;
		lastAt: string | null;
		lastAmount: number | null;
	};
	withdrawals: {
		total: number | null;
		pending: number | null;
		pendingCount: number | null;
	};
	kyc: "verified" | "pending" | "rejected" | "not_started" | null;
	flags: string[];
	bonuses: {
		name: string;
		amount: number | null;
		wagered: number | null;
		wager: number | null;
		expiresAt: string | null;
	}[];
	payments: {
		kind: "deposit" | "withdrawal";
		amount: number | null;
		status: string;
		method: string | null;
		at: string | null;
	}[];
};

export type PlayerLookup = {
	/** `demo`: the back office is not connected and the figures are made up. */
	source: "demo" | "backoffice";
	player: BackofficePlayer | null;
	link: string | null;
};

export const playersService = {
	find: async (
		query: { email?: string; login?: string; project?: string },
		signal?: AbortSignal,
	): Promise<PlayerLookup> => {
		const params = new URLSearchParams(
			Object.entries(query).filter(([, value]) => value) as [string, string][],
		);
		const response = await authenticatedFetch(`/api/players?${params}`, {
			signal,
		});
		const result = await response.json().catch(() => ({}));
		if (!response.ok)
			throw Object.assign(
				new Error(result.error ?? t("Не удалось получить данные игрока.")),
				{ status: response.status },
			);
		return result;
	},
};
