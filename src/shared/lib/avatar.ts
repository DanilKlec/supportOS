/** Public address of an avatar stored in the "avatars" bucket. */
export function avatarUrl(path?: string | null) {
	const base = import.meta.env.VITE_SUPABASE_URL?.trim();
	if (
		!path ||
		!base ||
		!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(webp|png|jpeg)$/.test(path)
	)
		return null;
	return `${base.replace(/\/+$/, "")}/storage/v1/object/public/avatars/${path}`;
}

/**
 * Shrinks a picked image to a square of `size` pixels (cropped to the centre)
 * and encodes it as WebP, falling back to PNG where WebP isn't supported.
 */
export async function prepareAvatar(file: File, size = 256): Promise<string> {
	if (!file.type.startsWith("image/")) throw new Error("not-image");
	const bitmap = await createImageBitmap(file);
	const side = Math.min(bitmap.width, bitmap.height);
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("no-canvas");
	context.drawImage(
		bitmap,
		(bitmap.width - side) / 2,
		(bitmap.height - side) / 2,
		side,
		side,
		0,
		0,
		size,
		size,
	);
	bitmap.close();
	const webp = canvas.toDataURL("image/webp", 0.86);
	return webp.startsWith("data:image/webp")
		? webp
		: canvas.toDataURL("image/png");
}

/**
 * Letters for an avatar without a picture: first letters of the first two
 * words that start with a letter ("Тестовый сотрудник" → "ТС"), or the first
 * letter of a single word ("visual" → "V", "Игрок 21" → "И"). Words made of
 * digits or symbols are skipped so a player number never becomes a letter.
 */
export function initials(name?: string | null, fallback = "?") {
	const words = (name ?? "").match(/[\p{L}][\p{L}\p{N}'’-]*/gu) ?? [];
	const letters = words.slice(0, 2).map((word) => [...word][0]);
	return (letters.join("") || fallback).toUpperCase();
}
