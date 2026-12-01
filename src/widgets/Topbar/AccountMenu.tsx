import { ChevronDown, LogOut } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { accountIdentity } from "@/features/settings/account-sections";

export function AccountMenu({
	email,
	name,
	onSignOut,
}: {
	email?: string;
	name?: string;
	onSignOut: () => Promise<void>;
}) {
	const { name: label, initials, address } = accountIdentity(email, name);
	const [open, setOpen] = useState(false);
	const container = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const panelId = useId();

	useEffect(() => {
		if (!open) return;
		const dismiss = (event: Event) => {
			if (
				event.target instanceof Node &&
				!container.current?.contains(event.target)
			)
				setOpen(false);
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			setOpen(false);
			trigger.current?.focus();
		};
		document.addEventListener("pointerdown", dismiss);
		document.addEventListener("focusin", dismiss);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("pointerdown", dismiss);
			document.removeEventListener("focusin", dismiss);
			document.removeEventListener("keydown", onKey);
		};
	}, [open]);

	return (
		<div className="product-account" ref={container}>
			<button
				type="button"
				className="product-account-trigger"
				ref={trigger}
				aria-label="Меню аккаунта"
				title={label}
				aria-expanded={open}
				aria-controls={open ? panelId : undefined}
				onClick={() => setOpen((state) => !state)}
			>
				<span className="product-account-avatar" aria-hidden="true">
					{initials}
				</span>
				<span className="product-account-name">{label}</span>
				<ChevronDown
					className="product-account-chevron"
					size={14}
					aria-hidden="true"
				/>
			</button>
			{open && (
				<div className="product-account-panel" id={panelId}>
					<div className="product-account-identity">
						<strong>{label}</strong>
						{address && <span>{address}</span>}
					</div>
					<button
						type="button"
						className="ui-button ui-button--ghost product-account-signout"
						onClick={() => {
							setOpen(false);
							trigger.current?.focus();
							void onSignOut();
						}}
					>
						<LogOut size={16} aria-hidden="true" /> Выйти из аккаунта
					</button>
				</div>
			)}
		</div>
	);
}
