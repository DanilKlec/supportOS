export type KnowledgeObjectType = "bind" | "folder" | "category";

export type ModalType =
	| "createBind"
	| "editBind"
	| "copyBind"
	| "bindHistory"
	| "findDuplicates"
	| "moveBind"
	| "createFolder"
	| "createCategory"
	| "renameNode"
	| "deleteNode";

export interface ModalPayload {
	categoryId?: string;
	folderId?: string;
	parentId?: string;
	bindId?: string;
	bindIds?: string[];
	moveFolderId?: string;
	language?: string;
	/** Text to copy instead of the stored translation, e.g. a "Мапа" bind already converted to the player's currency. */
	content?: string;
	id?: string;
	type?: KnowledgeObjectType;
	name?: string;
}

export interface ActiveModal {
	type: ModalType;
	payload?: ModalPayload;
}
