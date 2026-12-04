import { BindCard } from "#/components/binds/BindCard";
import type { Bind } from "#/entities/bind";
import { t } from "@/shared/i18n";

interface BindListProps {
	binds: Bind[];
	emptyMessage?: string;
}

export function BindList({
	binds,
	emptyMessage = t("Ничего не найдено"),
}: BindListProps) {
	if (binds.length === 0) {
		return (
			<div className="rounded-xl border border-border bg-surface px-4 py-16 text-center">
				<p className="text-sm text-muted">{emptyMessage}</p>
			</div>
		);
	}

	return (
		<div className="space-y-2">
			{binds.map((bind) => (
				<BindCard key={bind.id} bind={bind} />
			))}
		</div>
	);
}
