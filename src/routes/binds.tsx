import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { BindList } from "#/components/binds/BindList";
import { modalManager } from "#/shared/modals/modal.store";
import { useKnowledgeStore } from "#/store";
import { t } from "@/shared/i18n";
import { BindWorkspace } from "@/widgets/Workspace";

interface BindsSearch {
	categoryId?: string;
}

export const Route = createFileRoute("/binds")({
	validateSearch: (search: Record<string, unknown>): BindsSearch => ({
		categoryId:
			search.categoryId == null ? undefined : String(search.categoryId),
	}),
	component: BindsPage,
});

function BindsPage() {
	const { categoryId } = Route.useSearch();
	const binds = useKnowledgeStore((state) => state.binds);
	const visibleBinds = categoryId
		? binds.filter((bind) => bind.categoryId === categoryId && !bind.archived)
		: [];

	if (!categoryId) return <BindWorkspace />;

	return (
		<div className="flex h-full">
			<main className="flex-1 overflow-auto">
				<div className="mx-auto max-w-4xl p-6">
					<div className="ui-actions items-center mb-6 flex  justify-end">
						<button
							type="button"
							onClick={() => modalManager.open("createBind", { categoryId })}
							className="ui-button ui-button--primary flex items-center gap-1.5 bg-accent font-medium text-accent-foreground transition-colors hover:bg-accent/90"
						>
							<Plus size={16} />
							{t("Создать бинд")}
						</button>
					</div>

					<BindList binds={visibleBinds} />
				</div>
			</main>
		</div>
	);
}
