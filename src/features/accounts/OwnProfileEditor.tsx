import { useQueryClient } from "@tanstack/react-query";
import { Camera, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { AvatarContent, Button, Input } from "@/components/ui";
import { accessApi } from "./access-api";
import { t } from "@/shared/i18n";
import { prepareAvatar } from "@/shared/lib/avatar";
import "@/features/settings/account.css";
import { useAuthStore } from "@/store/auth.store";

type Saved = { display_name: string | null; avatar_path: string | null };

/** The signed-in user's own name and avatar. */
export function OwnProfileEditor({
	initials,
	onClose,
}: {
	initials: string;
	onClose?: () => void;
}) {
	const session = useAuthStore((state) => state.session);
	const setSession = useAuthStore((state) => state.setSession);
	const client = useQueryClient();
	const access = session?.user.access;
	const [name, setName] = useState(access?.display_name ?? "");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const file = useRef<HTMLInputElement>(null);
	const nameId = useId();
	if (!session || !access) return null;

	const save = async (body: Record<string, unknown>, done: string) => {
		setBusy(true);
		setError("");
		setNotice("");
		try {
			const saved = (await accessApi("own-profile", body)) as unknown as Saved;
			const current = useAuthStore.getState().session;
			if (current?.user.access)
				setSession({
					...current,
					user: {
						...current.user,
						access: {
							...current.user.access,
							display_name:
								saved.display_name ?? current.user.access.display_name,
							avatar_path: saved.avatar_path,
						},
					},
				});
			void client.invalidateQueries({ queryKey: ["accounts", "profile"] });
			setNotice(done);
		} catch (e) {
			setError(e instanceof Error ? e.message : t("Ошибка"));
		} finally {
			setBusy(false);
		}
	};

	const pick = async (picked?: File) => {
		if (!picked) return;
		if (file.current) file.current.value = "";
		let avatar: string;
		try {
			avatar = await prepareAvatar(picked);
		} catch {
			setError(t("Не удалось прочитать изображение. Выберите другой файл."));
			return;
		}
		await save({ avatar }, t("Аватар обновлён"));
	};

	const trimmed = name.trim();
	return (
		<section className="staff-profile-card own-profile-editor">
			<div className="account-card-header">
				<div className="min-w-0">
					<h3>{t("Имя и аватар")}</h3>
					<p>{t("Так вас видят коллеги в SupportOS.")}</p>
				</div>
				{onClose && (
					<Button type="button" variant="secondary" onClick={onClose}>
						{t("Готово")}
					</Button>
				)}
			</div>
			<div className="own-profile-row">
				<div
					className="account-avatar account-avatar--large"
					aria-hidden="true"
				>
					<AvatarContent path={access.avatar_path} initials={initials} />
				</div>
				<div className="own-profile-actions">
					<input
						ref={file}
						type="file"
						accept="image/png,image/jpeg,image/webp"
						className="sr-only"
						aria-label={t("Выбрать изображение для аватара")}
						onChange={(e) => void pick(e.target.files?.[0])}
					/>
					<Button
						type="button"
						disabled={busy}
						onClick={() => file.current?.click()}
					>
						<Camera size={15} aria-hidden="true" />
						{access.avatar_path ? t("Сменить аватар") : t("Загрузить аватар")}
					</Button>
					{access.avatar_path && (
						<Button
							type="button"
							variant="secondary"
							disabled={busy}
							onClick={() => void save({ avatar: null }, t("Аватар удалён"))}
						>
							<Trash2 size={15} aria-hidden="true" />
							{t("Удалить")}
						</Button>
					)}
					<small className="text-muted">
						{t("PNG, JPEG или WebP. Картинка обрежется до квадрата.")}
					</small>
				</div>
			</div>
			<form
				className="own-profile-name"
				onSubmit={(e) => {
					e.preventDefault();
					void save({ display_name: trimmed }, t("Имя сохранено"));
				}}
			>
				<label htmlFor={nameId}>{t("Имя в команде")}</label>
				<div>
					<Input
						id={nameId}
						value={name}
						placeholder={session.user.email.split("@")[0]}
						maxLength={120}
						disabled={busy}
						onChange={(e) => setName(e.target.value)}
					/>
					<Button
						type="submit"
						variant="primary"
						disabled={
							busy || !trimmed || trimmed === access.display_name.trim()
						}
					>
						{t("Сохранить имя")}
					</Button>
				</div>
			</form>
			{error && (
				<p role="alert" className="text-sm text-red-400">
					{error}
				</p>
			)}
			{notice && <output className="text-sm text-muted">{notice}</output>}
		</section>
	);
}
