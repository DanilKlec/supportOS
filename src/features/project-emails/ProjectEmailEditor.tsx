import { Mail, Plus, X } from "lucide-react";
import type { FormEvent } from "react";
import { createId, type EmailDraft } from "./email-draft";

export function ProjectEmailEditor({
	draft,
	editing,
	error,
	onCancel,
	onChange,
	onSubmit,
}: {
	draft: EmailDraft;
	editing: boolean;
	error: string;
	onCancel: () => void;
	onChange: (draft: EmailDraft) => void;
	onSubmit: (event: FormEvent) => void;
}) {
	const moveAddress = (index: number, direction: -1 | 1) => {
		const addresses = [...draft.addresses];
		[addresses[index], addresses[index + direction]] = [
			addresses[index + direction],
			addresses[index],
		];
		onChange({
			...draft,
			addresses: addresses.map((item, order) => ({ ...item, order })),
		});
	};
	return (
		<form onSubmit={onSubmit} className="border-b border-border p-4">
			<div className="mb-4 flex items-center justify-between gap-3">
				<div>
					<div className="flex items-center gap-2 text-sm font-semibold">
						<Mail size={16} />
						{editing ? "Редактировать проект" : "Добавить проект"}
					</div>
					<p className="mt-1 text-xs text-muted">
						Добавьте используемые адреса. Тип можно указать вручную.
					</p>
				</div>
				<button
					type="button"
					onClick={onCancel}
					className="ui-button ui-button--secondary ui-button--icon inline-flex items-center justify-center border border-border text-muted transition hover:bg-surface-elevated hover:text-foreground"
					aria-label="Закрыть редактор"
				>
					<X size={16} />
				</button>
			</div>

			<div className="grid gap-3 md:grid-cols-2">
				<label className="ui-field md:col-span-2">
					<span className="text-sm font-medium">Проект</span>
					<input
						value={draft.projectName}
						onChange={(event) =>
							onChange({ ...draft, projectName: event.target.value })
						}
						className="ui-input w-full border border-border bg-background outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/25"
						placeholder="Название проекта"
					/>
				</label>

				{draft.addresses.map((row, index) => (
					<fieldset
						key={row.id}
						className="md:col-span-2 rounded-lg border border-border p-3 space-y-3"
					>
						<legend>Почта {index + 1}</legend>
						<div className="grid gap-3 md:grid-cols-2">
							<label className="ui-field">
								Тип
								<input
									className="ui-input"
									required
									maxLength={100}
									list="email-types"
									value={row.type}
									onChange={(e) =>
										onChange({
											...draft,
											addresses: draft.addresses.map((v) =>
												v.id === row.id ? { ...v, type: e.target.value } : v,
											),
										})
									}
								/>
							</label>
							<EmailInput
								label="Почта"
								value={row.email}
								onChange={(email) =>
									onChange({
										...draft,
										addresses: draft.addresses.map((v) =>
											v.id === row.id ? { ...v, email } : v,
										),
									})
								}
							/>
							<label className="ui-field md:col-span-2">
								Комментарий
								<input
									className="ui-input"
									maxLength={2000}
									value={row.note || ""}
									onChange={(e) =>
										onChange({
											...draft,
											addresses: draft.addresses.map((v) =>
												v.id === row.id ? { ...v, note: e.target.value } : v,
											),
										})
									}
								/>
							</label>
						</div>
						<div className="ui-actions flex flex-wrap gap-2">
							<button
								type="button"
								className="ui-button ui-button--secondary"
								disabled={index === 0}
								onClick={() => moveAddress(index, -1)}
							>
								Выше
							</button>
							<button
								type="button"
								className="ui-button ui-button--secondary"
								disabled={index === draft.addresses.length - 1}
								onClick={() => moveAddress(index, 1)}
							>
								Ниже
							</button>
							<button
								type="button"
								className="ui-button ui-button--danger-quiet"
								onClick={() =>
									onChange({
										...draft,
										addresses: draft.addresses
											.filter((v) => v.id !== row.id)
											.map((item, order) => ({ ...item, order })),
									})
								}
							>
								Удалить адрес
							</button>
						</div>
					</fieldset>
				))}
				<datalist id="email-types">
					{[
						{ value: "Support", label: "Поддержка" },
						{ value: "KYC", label: "KYC" },
						{ value: "VIP", label: "VIP" },
						{ value: "Finance", label: "Финансы" },
						{ value: "Verification", label: "Верификация" },
						{ value: "Complaints", label: "Жалобы" },
						{ value: "Responsible Gaming", label: "Ответственная игра" },
					].map(({ value, label }) => (
						<option key={value} value={value} label={label} />
					))}
				</datalist>
				<button
					type="button"
					className="ui-button"
					disabled={draft.addresses.length >= 100}
					onClick={() =>
						onChange({
							...draft,
							addresses: [
								...draft.addresses,
								{
									id: createId("email"),
									type: "",
									email: "",
									order: draft.addresses.length,
								},
							],
						})
					}
				>
					+ Добавить адрес
				</button>
			</div>

			{error && (
				<div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
					{error}
				</div>
			)}

			<div className="ui-actions items-center mt-4 flex flex-wrap justify-end gap-2">
				<button
					type="button"
					onClick={onCancel}
					className="ui-button ui-button--secondary inline-flex items-center justify-center border border-border font-medium text-muted transition hover:bg-surface-elevated hover:text-foreground"
				>
					Отмена
				</button>
				<button
					type="submit"
					className="ui-button ui-button--primary inline-flex items-center justify-center gap-2 bg-accent font-semibold text-accent-foreground transition hover:bg-accent/90"
				>
					<Plus size={16} />
					{editing ? "Сохранить" : "Добавить"}
				</button>
			</div>
		</form>
	);
}

function EmailInput({
	label,
	value,
	onChange,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
}) {
	return (
		<label className="ui-field ">
			<span className="text-sm font-medium">{label}</span>
			<input
				type="email"
				value={value}
				onChange={(event) => onChange(event.target.value)}
				className="ui-input w-full border border-border bg-background outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/25"
				placeholder={`${label.toLowerCase()}@project.com`}
			/>
		</label>
	);
}
