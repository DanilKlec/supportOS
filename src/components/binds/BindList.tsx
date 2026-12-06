import { Inbox } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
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
		return <EmptyState icon={<Inbox size={20} />} title={emptyMessage} />;
	}

	return (
		<div className="space-y-2">
			{binds.map((bind) => (
				<BindCard key={bind.id} bind={bind} />
			))}
		</div>
	);
}
