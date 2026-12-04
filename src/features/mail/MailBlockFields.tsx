import { Plus, X } from "lucide-react";
import { useId } from "react";
import { t } from "@/shared/i18n";
import type { MailBlock, MailBlockType } from "../../../shared/mail-layout.js";

const mainFields: Partial<Record<MailBlockType, string>> = {
	brand: t("Название бренда"),
	hero: t("Заголовок обложки"),
	offer: t("Заголовок карточки"),
	signature: t("Имя в подписи"),
	footer: t("Текст подвала"),
	heading: t("Текст заголовка"),
	text: t("Текст блока"),
	image: t("Описание картинки"),
	button: t("Текст кнопки"),
};

const urlFields: Partial<Record<MailBlockType, string>> = {
	brand: t("Логотип"),
	hero: t("Изображение или GIF обложки"),
	offer: t("Иллюстрация карточки"),
	signature: t("Изображение подписи"),
	image: t("Ссылка на картинку или GIF"),
	button: t("Ссылка кнопки"),
};

const alignmentOptions = [
	["left", t("Слева")],
	["center", t("По центру")],
	["right", t("Справа")],
] as const;

export function MailLayoutSelect<T extends string>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T;
	options: ReadonlyArray<readonly [T, string]>;
	onChange: (value: T) => void;
}) {
	return (
		<label className="mail-field">
			{label}
			<select
				value={value}
				onChange={(event) => {
					const option = options.find(([key]) => key === event.target.value);
					if (option) onChange(option[0]);
				}}
			>
				{options.map(([key, title]) => (
					<option key={key} value={key}>
						{title}
					</option>
				))}
			</select>
		</label>
	);
}

export function MailBlockFields({
	block,
	onChange,
}: {
	block: MailBlock;
	onChange: (patch: Partial<MailBlock>) => void;
}) {
	const { type } = block;
	const fieldId = useId();
	const main = mainFields[type];
	const url = urlFields[type];
	if (type === "space")
		return (
			<MailLayoutSelect
				label={t("Высота отступа")}
				value={block.spaceHeight ?? "small"}
				options={[
					["small", "20 px"],
					["medium", "48 px"],
					["large", "96 px"],
					["extra", "160 px"],
				]}
				onChange={(spaceHeight) => onChange({ spaceHeight })}
			/>
		);
	if (!main) return null;
	const multiline = ["hero", "heading", "text", "footer"].includes(type);
	return (
		<div className="mail-block-fields">
			{(type === "hero" || type === "offer" || type === "brand") && (
				<label className="mail-field">
					{type === "brand" ? t("Слоган") : t("Надзаголовок")}
					<input
						value={block.eyebrow ?? ""}
						maxLength={100}
						onChange={(event) => onChange({ eyebrow: event.target.value })}
					/>
				</label>
			)}
			<label className="mail-field" htmlFor={fieldId}>
				{main}
				{multiline ? (
					<textarea
						id={fieldId}
						rows={type === "text" ? 4 : 2}
						maxLength={type === "hero" || type === "heading" ? 200 : 4000}
						value={block.text}
						onChange={(event) => onChange({ text: event.target.value })}
					/>
				) : (
					<input
						id={fieldId}
						maxLength={300}
						value={block.text}
						onChange={(event) => onChange({ text: event.target.value })}
					/>
				)}
			</label>
			{type === "hero" && (
				<label className="mail-field">
					{t("Акцентная строка")}
					<input
						value={block.accentLine ?? ""}
						maxLength={100}
						onChange={(event) => onChange({ accentLine: event.target.value })}
					/>
				</label>
			)}
			{(type === "hero" || type === "offer" || type === "signature") && (
				<label className="mail-field">
					{type === "signature"
						? t("Должность и контакты")
						: t("Дополнительный текст")}
					<textarea
						rows={3}
						maxLength={1200}
						value={block.description ?? ""}
						onChange={(event) => onChange({ description: event.target.value })}
					/>
				</label>
			)}
			{url && (
				<label className="mail-field">
					{url}
					<input
						type="url"
						inputMode="url"
						maxLength={2048}
						value={block.url}
						placeholder="https://…"
						onChange={(event) => onChange({ url: event.target.value })}
					/>
				</label>
			)}
			{type !== "image" && (
				<div className="mail-layout-fields-row">
					<MailLayoutSelect
						label={t("Выравнивание")}
						value={block.align ?? "left"}
						options={alignmentOptions}
						onChange={(align) => onChange({ align })}
					/>
					{type === "hero" && (
						<MailLayoutSelect
							label={t("Высота обложки")}
							value={block.heroHeight ?? "regular"}
							options={[
								["compact", t("Компактная")],
								["regular", t("Средняя")],
								["tall", t("Высокая")],
							]}
							onChange={(heroHeight) => onChange({ heroHeight })}
						/>
					)}
					{type === "button" && (
						<MailLayoutSelect
							label={t("Ширина кнопки")}
							value={block.buttonWidth ?? "auto"}
							options={[
								["auto", t("По тексту")],
								["full", t("На всю ширину")],
							]}
							onChange={(buttonWidth) => onChange({ buttonWidth })}
						/>
					)}
					{type === "offer" && (
						<MailLayoutSelect
							label={t("Изображение в карточке")}
							value={block.offerImagePlacement ?? "left"}
							options={[
								["left", t("Слева от текста")],
								["above", t("Над текстом")],
							]}
							onChange={(offerImagePlacement) =>
								onChange({ offerImagePlacement })
							}
						/>
					)}
				</div>
			)}
			{type === "hero" && (
				<div className="mail-layout-fields-row">
					<MailLayoutSelect
						label={t("Фокус изображения")}
						value={block.imagePosition ?? "right"}
						options={alignmentOptions}
						onChange={(imagePosition) => onChange({ imagePosition })}
					/>
					<MailLayoutSelect
						label={t("Затемнение изображения")}
						value={block.shade ?? "medium"}
						options={[
							["none", t("Без затемнения")],
							["medium", t("Среднее")],
							["strong", t("Сильное")],
						]}
						onChange={(shade) => onChange({ shade })}
					/>
				</div>
			)}
			{type === "button" && (
				<MailLayoutSelect
					label={t("Форма кнопки")}
					value={block.buttonShape ?? "rounded"}
					options={[
						["rounded", t("Скруглённая")],
						["pill", t("Овальная")],
					]}
					onChange={(buttonShape) => onChange({ buttonShape })}
				/>
			)}
			{type === "footer" && (
				<FooterLinks
					links={block.links ?? []}
					onChange={(links) => onChange({ links })}
				/>
			)}
		</div>
	);
}

function FooterLinks({
	links,
	onChange,
}: {
	links: NonNullable<MailBlock["links"]>;
	onChange: (links: NonNullable<MailBlock["links"]>) => void;
}) {
	const change = (slot: number, field: "text" | "url", value: string) =>
		onChange(
			links.map((link, i) => (i === slot ? { ...link, [field]: value } : link)),
		);
	return (
		<div className="mail-block-fields">
			{[0, 1, 2].slice(0, links.length).map((slot) => (
				<div className="mail-layout-footer-link" key={slot}>
					<label className="mail-field">
						{t("Текст ссылки {value}", { value: slot + 1 })}
						<input
							maxLength={80}
							value={links[slot].text}
							onChange={(event) => change(slot, "text", event.target.value)}
						/>
					</label>
					<label className="mail-field">
						{t("Адрес ссылки {value}", { value: slot + 1 })}
						<input
							type="url"
							maxLength={2048}
							placeholder="https://…"
							value={links[slot].url}
							onChange={(event) => change(slot, "url", event.target.value)}
						/>
					</label>
					<button
						type="button"
						className="mail-icon mail-delete"
						aria-label={t("Удалить ссылку {value}", { value: slot + 1 })}
						onClick={() => onChange(links.filter((_, i) => i !== slot))}
					>
						<X size={15} />
					</button>
				</div>
			))}
			{links.length < 3 && (
				<button
					type="button"
					className="mail-button mail-add-link"
					onClick={() => onChange([...links, { text: "", url: "" }])}
				>
					<Plus size={14} aria-hidden="true" /> {t("Добавить ссылку")}
				</button>
			)}
		</div>
	);
}
