import type { ChatwootConversation } from "@/services/chatwoot.service";

const crmUrls = {
	adwa: import.meta.env.VITE_CRM_ADWA_URL,
	whitelabels:
		import.meta.env.VITE_CRM_WHITELABELS_URL ||
		import.meta.env.VITE_CRM_WHITELABLES_URL,
	vortexino: import.meta.env.VITE_CRM_VORTEXINO_URL,
};

export function crmWorkspaceUrl(id: ChatwootConversation["crm"]) {
	if (!id || !Object.hasOwn(crmUrls, id)) return undefined;
	const value = crmUrls[id];
	if (!value) return undefined;
	try {
		const url = new URL(value);
		return url.protocol === "https:" && !url.username && !url.password
			? url.href
			: undefined;
	} catch {
		return undefined;
	}
}
