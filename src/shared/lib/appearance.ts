import { t } from "@/shared/i18n";
export type ThemeMode = "light" | "dark" | "system";
export type DensityMode = "comfortable" | "compact";
export type PaletteMode = "slate" | "glass" | "neutral" | "contrast" | "custom";
export type RadiusMode = "sharp" | "balanced" | "rounded";
export type FontScale = "small" | "normal" | "large";

export interface PaletteColors {
	background: string;
	foreground: string;
	surface: string;
	surfaceElevated: string;
	border: string;
	muted: string;
}

export interface AppearanceSettings {
	themeMode: ThemeMode;
	accent: string;
	density: DensityMode;
	palette: PaletteMode;
	customPalette: PaletteColors;
	radius: RadiusMode;
	fontScale: FontScale;
}

const GRAPHITE_ACCENT = "#a1a1aa";
const TURQUOISE_ACCENT = "#70d5d5";
const BLUE_ACCENT = "#3b82f6";
const SILVER_ACCENT = "#c4c4cb";
const RETIRED_ACCENT = "#d4b98c";

export const ACCENT_COLORS = [
	{ name: t("Серебристый"), value: SILVER_ACCENT },
	{ name: t("Бирюзовый"), value: TURQUOISE_ACCENT },
	{ name: t("Индиго"), value: "#8b9cff" },
	{ name: t("Графит"), value: GRAPHITE_ACCENT },
	{ name: t("Синий"), value: BLUE_ACCENT },
	{ name: t("Голубой"), value: "#06b6d4" },
	{ name: t("Изумрудный"), value: "#10b981" },
	{ name: t("Розовый"), value: "#f43f5e" },
	{ name: t("Янтарный"), value: "#f59e0b" },
] as const;

export const PALETTE_OPTIONS = [
	{
		name: t("Графитовый"),
		value: "slate",
		description: t("Мягкий графитовый фон и выразительные поверхности."),
	},
	{
		name: t("Графитовое стекло"),
		value: "glass",
		description: t(
			"Полупрозрачные панели и мягкий свет на графитовых поверхностях.",
		),
	},
	{
		name: t("Нейтральный"),
		value: "neutral",
		description: t("Чистые серые поверхности."),
	},
	{
		name: t("Контрастный"),
		value: "contrast",
		description: t("Более выразительные границы и текст."),
	},
	{
		name: t("Свой"),
		value: "custom",
		description: t("Собственные цвета рабочего пространства."),
	},
] as const;

export const CUSTOM_PALETTE_FIELDS: Array<{
	key: keyof PaletteColors;
	name: string;
}> = [
	{ key: "background", name: t("Фон") },
	{ key: "foreground", name: t("Текст") },
	{ key: "surface", name: t("Поверхность") },
	{ key: "surfaceElevated", name: t("Приподнятая поверхность") },
	{ key: "border", name: t("Граница") },
	{ key: "muted", name: t("Приглушённый текст") },
];

export const RADIUS_OPTIONS = [
	{ name: t("Острый"), value: "sharp", description: t("Более строгие углы.") },
	{
		name: t("Сбалансированный"),
		value: "balanced",
		description: t("Умеренное скругление элементов."),
	},
	{
		name: t("Закруглённый"),
		value: "rounded",
		description: t("Более мягкие элементы управления."),
	},
] as const;

export const FONT_SCALE_OPTIONS = [
	{ name: t("Маленький"), value: "small" },
	{ name: t("Обычный"), value: "normal" },
	{ name: t("Большой"), value: "large" },
] as const;

const THEME_MODE_KEY = "supportos-theme-mode";
const LEGACY_THEME_KEY = "supportos-theme";
const STARTUP_COLORS_KEY = "supportos-startup-colors";
const DENSITY_KEY = "supportos-density";
const ACCENT_KEY = "supportos-accent:v3";
const LEGACY_ACCENT_KEY = "supportos-accent:v2";
const PALETTE_KEY = "supportos-palette:v2";
const CUSTOM_PALETTE_KEY = "supportos-custom-palette";
const RADIUS_KEY = "supportos-radius";
const FONT_SCALE_KEY = "supportos-font-scale";

const DEFAULT_CUSTOM_PALETTE: PaletteColors = {
	background: "#15181d",
	foreground: "#f2f4f7",
	surface: "#1d2127",
	surfaceElevated: "#272c34",
	border: "#353b45",
	muted: "#a4acb8",
};

const DEFAULT_APPEARANCE: AppearanceSettings = {
	themeMode: "dark",
	accent: SILVER_ACCENT,
	density: "compact",
	palette: "glass",
	customPalette: DEFAULT_CUSTOM_PALETTE,
	radius: "rounded",
	fontScale: "small",
};

export function getDefaultAppearanceSettings(): AppearanceSettings {
	return {
		...DEFAULT_APPEARANCE,
		customPalette: { ...DEFAULT_APPEARANCE.customPalette },
	};
}

export const APPEARANCE_CHANGED = "supportos:appearance-changed";

export function restoreWorkspaceDensity(value: unknown) {
	if (
		getStoredValue(DENSITY_KEY) ||
		(value !== "compact" && value !== "comfortable")
	)
		return;
	window.localStorage.setItem(DENSITY_KEY, value);
	applyAppearance();
	window.dispatchEvent(new Event(APPEARANCE_CHANGED));
}

const PALETTES: Record<
	Exclude<PaletteMode, "custom">,
	Record<"light" | "dark", PaletteColors>
> = {
	glass: {
		light: {
			background: "#eeeeef",
			foreground: "#202024",
			surface: "#fafafb",
			surfaceElevated: "#e2e2e5",
			border: "#c8c8cd",
			muted: "#585861",
		},
		dark: {
			background: "#101014",
			foreground: "#fafafc",
			surface: "#1c1d22",
			surfaceElevated: "#2a2b32",
			border: "#474954",
			muted: "#cccdd5",
		},
	},
	slate: {
		light: {
			background: "#f3f5f8",
			foreground: "#1b2028",
			surface: "#ffffff",
			surfaceElevated: "#e9edf3",
			border: "#dce2ea",
			muted: "#687384",
		},
		dark: {
			background: "#15181d",
			foreground: "#f2f4f7",
			surface: "#1d2127",
			surfaceElevated: "#272c34",
			border: "#353b45",
			muted: "#a4acb8",
		},
	},
	neutral: {
		light: {
			background: "#fafafa",
			foreground: "#171717",
			surface: "#ffffff",
			surfaceElevated: "#f5f5f5",
			border: "#e5e5e5",
			muted: "#737373",
		},
		dark: {
			background: "#0a0a0a",
			foreground: "#e5e5e5",
			surface: "#171717",
			surfaceElevated: "#262626",
			border: "#262626",
			muted: "#a3a3a3",
		},
	},
	contrast: {
		light: {
			background: "#ffffff",
			foreground: "#020617",
			surface: "#ffffff",
			surfaceElevated: "#f8fafc",
			border: "#cbd5e1",
			muted: "#475569",
		},
		dark: {
			background: "#020617",
			foreground: "#f8fafc",
			surface: "#0f172a",
			surfaceElevated: "#1e293b",
			border: "#334155",
			muted: "#cbd5e1",
		},
	},
};

const RADIUS_VALUES: Record<RadiusMode, Record<string, string>> = {
	sharp: {
		"--radius-sm": "0.125rem",
		"--radius-md": "0.25rem",
		"--radius-lg": "0.375rem",
		"--radius-xl": "0.5rem",
		"--radius-2xl": "0.625rem",
		"--radius-3xl": "0.75rem",
	},
	balanced: {
		"--radius-sm": "0.25rem",
		"--radius-md": "0.375rem",
		"--radius-lg": "0.5rem",
		"--radius-xl": "0.75rem",
		"--radius-2xl": "1rem",
		"--radius-3xl": "1.25rem",
	},
	rounded: {
		"--radius-sm": "0.375rem",
		"--radius-md": "0.5rem",
		"--radius-lg": "0.75rem",
		"--radius-xl": "1rem",
		"--radius-2xl": "1.25rem",
		"--radius-3xl": "1.5rem",
	},
};

const FONT_SIZES: Record<FontScale, number> = {
	small: 15,
	normal: 16,
	large: 17,
};

function isThemeMode(value: string | null): value is ThemeMode {
	return value === "light" || value === "dark" || value === "system";
}

function isDensityMode(value: string | null): value is DensityMode {
	return value === "comfortable" || value === "compact";
}

function isPaletteMode(value: string | null): value is PaletteMode {
	return (
		value === "slate" ||
		value === "glass" ||
		value === "neutral" ||
		value === "contrast" ||
		value === "custom"
	);
}

function isRadiusMode(value: string | null): value is RadiusMode {
	return value === "sharp" || value === "balanced" || value === "rounded";
}

function isFontScale(value: string | null): value is FontScale {
	return value === "small" || value === "normal" || value === "large";
}

function getStoredValue(key: string) {
	if (typeof window === "undefined") return null;

	return window.localStorage.getItem(key);
}

function isHexColor(value: unknown): value is string {
	return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

function getAccentForeground(hexColor: string) {
	if (hexColor === SILVER_ACCENT) return "#101014";

	const channels = hexColor
		.slice(1)
		.match(/.{2}/g)
		?.map((channel) => {
			const value = Number.parseInt(channel, 16) / 255;
			return value <= 0.04045
				? value / 12.92
				: ((value + 0.055) / 1.055) ** 2.4;
		});
	if (!channels || channels.length !== 3) return "#ffffff";
	const luminance =
		channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
	return luminance > 0.19 ? "#101426" : "#ffffff";
}

function resolveAccent(accent: string, theme: "light" | "dark") {
	if (accent === SILVER_ACCENT && theme === "light") return "#55555e";
	if (accent === BLUE_ACCENT) return theme === "dark" ? "#60a5fa" : "#1d4ed8";
	if (accent === TURQUOISE_ACCENT && theme === "light") return "#166b73";
	return accent;
}

function getStoredCustomPalette(): PaletteColors {
	const stored = getStoredValue(CUSTOM_PALETTE_KEY);

	if (!stored) return { ...DEFAULT_CUSTOM_PALETTE };

	try {
		const parsed = JSON.parse(stored) as Partial<PaletteColors>;
		const palette =
			parsed && typeof parsed === "object" ? parsed : DEFAULT_CUSTOM_PALETTE;

		return {
			background: isHexColor(palette.background)
				? palette.background
				: DEFAULT_CUSTOM_PALETTE.background,
			foreground: isHexColor(palette.foreground)
				? palette.foreground
				: DEFAULT_CUSTOM_PALETTE.foreground,
			surface: isHexColor(palette.surface)
				? palette.surface
				: DEFAULT_CUSTOM_PALETTE.surface,
			surfaceElevated: isHexColor(palette.surfaceElevated)
				? palette.surfaceElevated
				: DEFAULT_CUSTOM_PALETTE.surfaceElevated,
			border: isHexColor(palette.border)
				? palette.border
				: DEFAULT_CUSTOM_PALETTE.border,
			muted: isHexColor(palette.muted)
				? palette.muted
				: DEFAULT_CUSTOM_PALETTE.muted,
		};
	} catch {
		return { ...DEFAULT_CUSTOM_PALETTE };
	}
}

export function getSystemTheme(): "light" | "dark" {
	if (typeof window === "undefined") return "dark";

	return window.matchMedia("(prefers-color-scheme: dark)").matches
		? "dark"
		: "light";
}

export function resolveThemeMode(themeMode: ThemeMode): "light" | "dark" {
	return themeMode === "system" ? getSystemTheme() : themeMode;
}

export function getAppearanceSettings(): AppearanceSettings {
	const themeMode =
		getStoredValue(THEME_MODE_KEY) ?? getStoredValue(LEGACY_THEME_KEY);
	const savedAccent = getStoredValue(ACCENT_KEY);
	const legacyAccent = getStoredValue(LEGACY_ACCENT_KEY);
	const accent = isHexColor(savedAccent)
		? savedAccent
		: legacyAccent?.toLowerCase() === BLUE_ACCENT
			? null
			: legacyAccent;
	const density = getStoredValue(DENSITY_KEY);
	const palette = getStoredValue(PALETTE_KEY);
	const customPalette = getStoredCustomPalette();
	const radius = getStoredValue(RADIUS_KEY);
	const fontScale = getStoredValue(FONT_SCALE_KEY);

	return {
		themeMode: isThemeMode(themeMode)
			? themeMode
			: DEFAULT_APPEARANCE.themeMode,
		accent:
			isHexColor(accent) && accent.toLowerCase() !== RETIRED_ACCENT
				? accent
				: DEFAULT_APPEARANCE.accent,
		density: isDensityMode(density) ? density : DEFAULT_APPEARANCE.density,
		palette: isPaletteMode(palette) ? palette : DEFAULT_APPEARANCE.palette,
		customPalette,
		radius: isRadiusMode(radius) ? radius : DEFAULT_APPEARANCE.radius,
		fontScale: isFontScale(fontScale)
			? fontScale
			: DEFAULT_APPEARANCE.fontScale,
	};
}

export function applyAppearance(settings = getAppearanceSettings()) {
	if (typeof document === "undefined") return;

	const resolvedTheme = resolveThemeMode(settings.themeMode);
	const root = document.documentElement;
	const palette =
		settings.palette === "custom"
			? { ...DEFAULT_CUSTOM_PALETTE, ...settings.customPalette }
			: PALETTES[settings.palette][resolvedTheme];
	const baseFontSize = FONT_SIZES[settings.fontScale];
	const fontSize =
		settings.density === "compact" ? baseFontSize - 1 : baseFontSize;

	root.classList.toggle("dark", resolvedTheme === "dark");
	root.style.colorScheme = resolvedTheme;
	root.dataset.themeMode = settings.themeMode;
	root.dataset.density = settings.density;
	root.dataset.palette = settings.palette;
	root.dataset.radius = settings.radius;
	root.style.setProperty("--color-background", palette.background);
	root.style.setProperty("--color-foreground", palette.foreground);
	root.style.setProperty("--color-surface", palette.surface);
	root.style.setProperty("--color-surface-elevated", palette.surfaceElevated);
	root.style.setProperty("--color-border", palette.border);
	root.style.setProperty("--color-muted", palette.muted);
	const accent = resolveAccent(settings.accent, resolvedTheme);
	root.style.setProperty("--color-accent", accent);
	root.style.setProperty(
		"--color-accent-foreground",
		getAccentForeground(accent),
	);
	root.style.setProperty("--supportos-font-size", `${fontSize}px`);

	for (const [key, value] of Object.entries(RADIUS_VALUES[settings.radius])) {
		root.style.setProperty(key, value);
	}

	if (typeof window !== "undefined") {
		window.localStorage.setItem(LEGACY_THEME_KEY, resolvedTheme);
		// public/theme-init.js paints the start card with these before the bundle
		// loads, so it matches the palette instead of flashing the default one.
		window.localStorage.setItem(
			STARTUP_COLORS_KEY,
			JSON.stringify({
				theme: resolvedTheme,
				"--color-background": palette.background,
				"--color-foreground": palette.foreground,
				"--color-surface": palette.surface,
				"--color-border": palette.border,
				"--color-muted": palette.muted,
			}),
		);
	}
}

export function saveAppearanceSettings(settings: AppearanceSettings) {
	if (typeof window !== "undefined") {
		window.localStorage.setItem(THEME_MODE_KEY, settings.themeMode);
		window.localStorage.setItem(ACCENT_KEY, settings.accent);
		window.localStorage.setItem(DENSITY_KEY, settings.density);
		window.localStorage.setItem(PALETTE_KEY, settings.palette);
		window.localStorage.setItem(
			CUSTOM_PALETTE_KEY,
			JSON.stringify(settings.customPalette),
		);
		window.localStorage.setItem(RADIUS_KEY, settings.radius);
		window.localStorage.setItem(FONT_SCALE_KEY, settings.fontScale);
	}

	applyAppearance(settings);
	if (typeof window !== "undefined")
		window.dispatchEvent(new Event(APPEARANCE_CHANGED));
}

export function onSystemThemeChange(callback: () => void) {
	if (typeof window === "undefined") return () => {};

	const media = window.matchMedia("(prefers-color-scheme: dark)");

	media.addEventListener("change", callback);

	return () => media.removeEventListener("change", callback);
}
