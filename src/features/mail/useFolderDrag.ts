import { type DragEvent, useState } from "react";
import { dropReorder } from "./mail-workspace-model";

const dragType = "application/x-supportos-mail-folder";
type Place = "before" | "after";

/**
 * Drag and drop to reorder a flat list, the same native drag the bind tree
 * uses. Returns props for each row and whether a drag is in progress.
 */
export function useFolderDrag(
	ids: readonly string[],
	onReorder: (next: string[]) => void,
	enabled = true,
) {
	const [dragged, setDragged] = useState<string>();
	const [target, setTarget] = useState<{ id: string; place: Place }>();
	const reset = () => {
		setDragged(undefined);
		setTarget(undefined);
	};
	const placeOf = (event: DragEvent<HTMLElement>): Place => {
		const box = event.currentTarget.getBoundingClientRect();
		return event.clientY < box.top + box.height / 2 ? "before" : "after";
	};
	const rowProps = (id: string) =>
		enabled
			? {
					draggable: true,
					"data-dragging": dragged === id || undefined,
					"data-drop":
						(target?.id === id && dragged !== id && target.place) || undefined,
					onDragStart: (event: DragEvent<HTMLElement>) => {
						event.dataTransfer.effectAllowed = "move";
						event.dataTransfer.setData(dragType, id);
						setDragged(id);
					},
					onDragOver: (event: DragEvent<HTMLElement>) => {
						if (!dragged) return;
						event.preventDefault();
						event.dataTransfer.dropEffect = "move";
						const place = placeOf(event);
						if (target?.id !== id || target.place !== place)
							setTarget({ id, place });
					},
					onDrop: (event: DragEvent<HTMLElement>) => {
						if (!dragged) return;
						event.preventDefault();
						const next = dropReorder(ids, dragged, id, placeOf(event));
						reset();
						if (next.some((value, index) => value !== ids[index]))
							onReorder(next);
					},
					onDragEnd: reset,
				}
			: {};
	return { rowProps, dragging: Boolean(dragged) };
}
