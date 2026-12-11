import { LogOut } from "lucide-react";
import { useState } from "react";
import { supabaseService } from "@/services/supabase.service";
import { useToast } from "@/shared/hooks/useToast";
import { t } from "@/shared/i18n";

export function AccountSignOutButton() {
	const { showToast } = useToast();
	const [busy, setBusy] = useState(false);
	async function signOut() {
		setBusy(true);
		try {
			await supabaseService.signOut();
		} catch {
			showToast(t("Не удалось выйти. Повторите попытку."), { variant: "error" });
			setBusy(false);
			return;
		}
		showToast(t("Вы вышли из аккаунта"));
		setBusy(false);
	}
	return (
		<button
			type="button"
			className="account-signout"
			disabled={busy}
			onClick={() => void signOut()}
		>
			<LogOut size={16} aria-hidden="true" />
			{busy ? t("Выходим…") : t("Выйти")}
		</button>
	);
}
