import { LoadingState } from "@/components/ui/LoadingState";
import { lazy, Suspense } from "react";
import { t } from "@/shared/i18n";
import { BaseModal } from "./BaseModal";
import { useModalStore } from "./modal.store";

const ModalRoot = lazy(() =>
	import("./ModalRoot").then((module) => ({ default: module.ModalRoot })),
);

export function LazyModalRoot() {
	const active = useModalStore((state) => state.activeModal);
	const close = useModalStore((state) => state.closeModal);
	if (!active) return null;
	return (
		<Suspense
			fallback={
				<BaseModal title={t("Открываем окно…")} onClose={close}>
					<LoadingState message={t("Загрузка…")} />
				</BaseModal>
			}
		>
			<ModalRoot />
		</Suspense>
	);
}
