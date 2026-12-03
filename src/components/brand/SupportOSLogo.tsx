import { useId } from "react";

interface SupportOSLogoProps {
	className?: string;
	title?: string;
}

/** Graphite glass tile with a silver glyph; matches public/icon.svg. */
export function SupportOSLogo({
	className = "h-8 w-8",
	title = "SupportOS",
}: SupportOSLogoProps) {
	const id = useId().replace(/:/g, "");
	const tile = `${id}-tile`;
	const silver = `${id}-silver`;
	const rim = `${id}-rim`;
	return (
		<svg
			viewBox="0 0 48 48"
			role="img"
			aria-label={title}
			className={className}
			fill="none"
		>
			<defs>
				<linearGradient id={tile} x1="0" y1="0" x2="0" y2="1">
					<stop offset="0" stopColor="#3a3c45" />
					<stop offset="1" stopColor="#111217" />
				</linearGradient>
				<linearGradient id={rim} x1="0" y1="0" x2="0" y2="1">
					<stop offset="0" stopColor="#ffffff" stopOpacity="0.4" />
					<stop offset="0.5" stopColor="#ffffff" stopOpacity="0.06" />
					<stop offset="1" stopColor="#ffffff" stopOpacity="0.14" />
				</linearGradient>
				<linearGradient id={silver} x1="0" y1="0" x2="0" y2="1">
					<stop offset="0" stopColor="#fbfbfd" />
					<stop offset="1" stopColor="#b4b7c1" />
				</linearGradient>
			</defs>
			<rect width="48" height="48" rx="12" fill={`url(#${tile})`} />
			<rect
				x="0.5"
				y="0.5"
				width="47"
				height="47"
				rx="11.5"
				stroke={`url(#${rim})`}
			/>
			<path
				d="M14 15.5C14 13.6 15.6 12 17.5 12h13c1.9 0 3.5 1.6 3.5 3.5v17c0 1.9-1.6 3.5-3.5 3.5h-13c-1.9 0-3.5-1.6-3.5-3.5v-17Z"
				fill={`url(#${silver})`}
			/>
			<path
				d="M18 19h12M18 24h8M18 29h12"
				stroke="#1a1b21"
				strokeLinecap="round"
				strokeWidth="2.6"
			/>
			<circle cx="34" cy="14" r="5" fill="#16171c" />
			<circle cx="34" cy="14" r="2.2" fill={`url(#${silver})`} />
		</svg>
	);
}
