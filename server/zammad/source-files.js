import { chatwootEnvironment } from '../chatwoot/instance.js';
import { ticketMailAttachment } from '../mail/index.js';

const maxBytes = 10 * 1024 * 1024;

const base64 = (value) => String(value).replaceAll('-', '+').replaceAll('_', '/');

async function chatFile(env, file) {
	// Only files Chatwoot itself serves: a link to anywhere else is not fetched.
	const base = chatwootEnvironment(env).CHATWOOT_BASE_URL?.trim();
	if (!base || !URL.canParse(base) || new URL(file.url).origin !== new URL(base).origin)
		throw new Error('foreign file');
	const response = await fetch(file.url, { signal: AbortSignal.timeout(15_000) });
	if (!response.ok) throw new Error(`file ${response.status}`);
	const declared = Number(response.headers.get('content-length') ?? 0);
	if (declared > maxBytes) throw new Error('too large');
	const bytes = Buffer.from(await response.arrayBuffer());
	return { filename: file.name, data: bytes.toString('base64'), 'mime-type': response.headers.get('content-type') ?? 'application/octet-stream', size: bytes.length };
}

async function mailFile(env, source, file) {
	const result = await ticketMailAttachment(env, source.mailboxId, source.threadId, file.messageId, file.fileId);
	const data = base64(result.data);
	return { filename: result.name || file.name, data, 'mime-type': result.type || 'application/octet-stream', size: Math.floor(data.length * 0.75) };
}

/**
 * The files of the attached messages as Zammad attachments. A file that cannot be
 * fetched does not stop the ticket: its name is listed as missing instead.
 */
export async function loadSourceFiles(env, kind, source) {
	const files = Array.isArray(source?.files) ? source.files : [];
	const attachments = [];
	const missing = [];
	let total = 0;
	for (const file of files) {
		try {
			const loaded = kind === 'chat' ? await chatFile(env, file) : await mailFile(env, source, file);
			if (total + loaded.size > maxBytes) throw new Error('too large');
			total += loaded.size;
			const { size, ...attachment } = loaded;
			attachments.push(attachment);
		} catch {
			missing.push(file.name);
		}
	}
	return { attachments, missing };
}
