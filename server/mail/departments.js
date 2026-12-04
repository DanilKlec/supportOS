import { db } from '../supabase-rest.js';
import { mailError } from './google.js';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Departments of the given mailboxes, or every department for someone who manages them. */
export async function mailDepartments(env, mailboxes, all) {
	const used = [...new Set(mailboxes.map((box) => box.department_id).filter(Boolean))];
	if (!all && !used.length) return [];
	const filter = all ? '' : `&id=in.(${used.join(',')})`;
	return await db(env, `supportos_mail_departments?select=id,name,color&order=name${filter}`) ?? [];
}

export async function changeMailDepartment(env, action, body) {
	if (action === 'department-delete') {
		if (!uuid.test(body.id ?? '')) throw mailError('Выберите отдел.');
		await db(env, `supportos_mail_departments?id=eq.${body.id}`, undefined, 'DELETE');
		return { ok: true };
	}
	const name = typeof body.name === 'string' ? body.name.trim() : '';
	if (!name || name.length > 60 || /[\u0000-\u001f]/.test(name)) throw mailError('Введите название отдела до 60 символов.');
	if (['без отдела', 'все ящики'].includes(name.toLowerCase())) throw mailError('Это название занято, выберите другое.');
	const color = Number(body.color ?? 0);
	if (!Number.isInteger(color) || color < 0 || color > 31) throw mailError('Выберите цвет из списка.');
	if (body.id != null && !uuid.test(body.id)) throw mailError('Выберите отдел.');
	const ids = Array.isArray(body.mailboxIds) ? [...new Set(body.mailboxIds)] : null;
	if (!ids || ids.length > 1000 || ids.some((id) => typeof id !== 'string' || !uuid.test(id))) throw mailError('Выберите ящики отдела.');
	try {
		const id = await db(env, 'rpc/supportos_mail_save_department', {
			department: body.id ?? null, department_name: name, department_color: color, mailbox_ids: ids,
		}, 'POST', { returnRows: true });
		return { id };
	} catch (error) {
		if (error.storageCode === '23505') throw mailError('Отдел с таким названием уже есть.', 409);
		throw error;
	}
}
