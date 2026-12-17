/**
 * Zammad integration PREVIEW. Nothing here talks to Zammad: groups, people,
 * tickets and messages are made up and live only in this browser's
 * localStorage. The real integration would call the Zammad REST API
 * (/api/v1/tickets, /api/v1/ticket_articles) from the server with an access
 * token and take changes from a Zammad webhook (trigger).
 */

export type ZammadState =
	| "new"
	| "open"
	| "pending reminder"
	| "pending close"
	| "closed"
	// A connected Zammad may have its own states.
	| (string & {});
export type ZammadPriority = 1 | 2 | 3;
export type ZammadChannel = "email" | "chat" | "phone" | "web" | "telegram";
export type ZammadArticle = {
	id: string;
	from: string;
	/** customer writes in, agent answers, note is internal. */
	sender: "customer" | "agent" | "system";
	type: ZammadChannel | "note";
	internal: boolean;
	body: string;
	at: string;
	/** Screenshots and documents of the message. */
	files?: { id: number; name: string; size: number; type: string }[];
};
export type ZammadTicket = {
	id: string;
	number: string;
	title: string;
	state: ZammadState;
	priority: ZammadPriority;
	group: string;
	owner: string | null;
	customer: { name: string; email: string; organization?: string };
	channel: ZammadChannel;
	tags: string[];
	createdAt: string;
	updatedAt: string;
	/** SLA: when the ticket escalates; null when no SLA applies. */
	escalationAt: string | null;
	pendingUntil: string | null;
	articles: ZammadArticle[];
	/** Messages in the ticket when the list does not carry them. */
	articleCount?: number;
	/** Zammad state type of a live ticket: new, open, pending reminder, closed… */
	stateType?: string;
	/** The SupportOS letter or chat the ticket was created from: the customer is answered there. */
	source?: { kind: "mail" | "chat"; path: string } | null;
	/** Player found in SupportOS by the customer's email. */
	player?: {
		login: string;
		project: string;
		segment: string;
		balance: string;
		ticket?: string;
	};
};

export const zammadInstance = {
	url: "https://support.example-zammad.com",
	version: "6.5",
	agent: "SupportOS Integration",
};

export const zammadStates: { id: ZammadState; name: string; color: string }[] =
	[
		{ id: "new", name: "Новый", color: "#60a5fa" },
		{ id: "open", name: "Открыт", color: "#f59e0b" },
		{
			id: "pending reminder",
			name: "Ожидание · напоминание",
			color: "#a78bfa",
		},
		{ id: "pending close", name: "Ожидание · закрыть", color: "#94a3b8" },
		{ id: "closed", name: "Закрыт", color: "#34d399" },
	];
export const zammadPriorities: Record<ZammadPriority, string> = {
	1: "Низкий",
	2: "Обычный",
	3: "Высокий",
};
export const zammadGroups = [
	"Поддержка L1",
	"Финансы",
	"VIP",
	"KYC",
	"Тех. отдел",
];
export const zammadAgents = [
	"Мария Белова",
	"Айдар Нуриев",
	"Ксения Орлова",
	"Игорь Демин",
];
export const me = "Мария Белова";

export type Overview = {
	id: string;
	name: string;
	match: (ticket: ZammadTicket, now: number, me: string | null) => boolean;
	/** Closed tickets this overview still shows in the board's last column for a day. */
	recentlyClosed?: (ticket: ZammadTicket, me: string | null) => boolean;
};
const closedTypes = new Set(["closed", "merged", "removed"]);
const typeOf = (ticket: ZammadTicket) => ticket.stateType ?? ticket.state;
const active = (ticket: ZammadTicket) => !closedTypes.has(typeOf(ticket));

/** How long a solved ticket stays in sight in the board's last column. */
export const RECENTLY_CLOSED_MS = 24 * 60 * 60 * 1000;

/** A solved ticket the overview keeps showing for a while after it was closed. */
export function closedLately(
	overview: Overview,
	ticket: ZammadTicket,
	now: number,
	me: string | null,
) {
	return (
		!active(ticket) &&
		Boolean(overview.recentlyClosed?.(ticket, me)) &&
		now - Date.parse(ticket.updatedAt) <= RECENTLY_CLOSED_MS
	);
}
export const overviews: Overview[] = [
	{
		id: "mine",
		name: "Мои назначенные",
		match: (ticket, _now, me) =>
			Boolean(me) &&
			ticket.owner === me &&
			(typeOf(ticket) === "new" || typeOf(ticket) === "open"),
		recentlyClosed: (ticket, me) => Boolean(me) && ticket.owner === me,
	},
	{
		id: "unassigned",
		name: "Не назначенные",
		match: (ticket) => active(ticket) && !ticket.owner,
	},
	{
		id: "pending",
		name: "Мои ожидающие",
		match: (ticket, _now, me) =>
			Boolean(me) &&
			ticket.owner === me &&
			typeOf(ticket).startsWith("pending"),
	},
	{
		id: "escalated",
		name: "Эскалированные",
		match: (ticket, now) =>
			active(ticket) &&
			ticket.escalationAt !== null &&
			Date.parse(ticket.escalationAt) <= now,
	},
	{
		id: "open",
		name: "Все открытые",
		match: active,
		recentlyClosed: () => true,
	},
	{ id: "all", name: "Все тикеты", match: () => true },
];

const min = (minutes: number) =>
	new Date(Date.now() - minutes * 60_000).toISOString();

function seed(): ZammadTicket[] {
	const article = (
		from: string,
		sender: ZammadArticle["sender"],
		type: ZammadArticle["type"],
		body: string,
		minutesAgo: number,
	): ZammadArticle => ({
		id: crypto.randomUUID(),
		from,
		sender,
		type,
		internal: type === "note",
		body,
		at: min(minutesAgo),
	});
	return [
		{
			id: "z1",
			number: "31057",
			title: "Вывод на карту висит в статусе «Обработка» третий день",
			state: "open",
			priority: 3,
			group: "Финансы",
			owner: me,
			customer: { name: "Иван Петров", email: "ivan.petrov@example.test" },
			channel: "email",
			tags: ["вывод", "карта"],
			createdAt: min(3 * 24 * 60),
			updatedAt: min(35),
			escalationAt: min(20),
			pendingUntil: null,
			player: {
				login: "ivan77",
				project: "Тестовый проект",
				segment: "Регулярный",
				balance: "46 EUR",
				ticket: "T-212",
			},
			articles: [
				article(
					"Иван Петров",
					"customer",
					"email",
					"Здравствуйте! 4 дня назад заказал вывод 165 EUR на карту, деньги списались с баланса, но платёж до сих пор «в обработке». Что происходит?",
					3 * 24 * 60,
				),
				article(
					"Мария Белова",
					"agent",
					"email",
					"Иван, добрый день! Проверяем платёж с платёжным отделом, вернусь с ответом сегодня.",
					3 * 24 * 60 - 40,
				),
				article(
					"Мария Белова",
					"agent",
					"note",
					"Финансы: платёж застрял у провайдера, ждём ответ шлюза. Создан тикет SupportOS T-212.",
					35,
				),
			],
		},
		{
			id: "z2",
			number: "31058",
			title: "Не приходит код подтверждения при входе",
			state: "new",
			priority: 2,
			group: "Поддержка L1",
			owner: null,
			customer: { name: "Ольга Смирнова", email: "olga.s@example.test" },
			channel: "chat",
			tags: ["2fa"],
			createdAt: min(18),
			updatedAt: min(18),
			escalationAt: min(-42),
			pendingUntil: null,
			player: {
				login: "olga_s",
				project: "Тестовый проект",
				segment: "Новый",
				balance: "0 EUR",
			},
			articles: [
				article(
					"Ольга Смирнова",
					"customer",
					"chat",
					"Пытаюсь войти, код по SMS не приходит уже полчаса. Номер правильный.",
					18,
				),
			],
		},
		{
			id: "z3",
			number: "31059",
			title: "Запрос на повышение лимитов вывода",
			state: "open",
			priority: 3,
			group: "VIP",
			owner: "Ксения Орлова",
			customer: {
				name: "Алексей Воронцов",
				email: "a.vorontsov@example.test",
				organization: "VIP",
			},
			channel: "telegram",
			tags: ["vip", "лимиты"],
			createdAt: min(5 * 60),
			updatedAt: min(50),
			escalationAt: min(-180),
			pendingUntil: null,
			player: {
				login: "vorontsov",
				project: "Тестовый проект",
				segment: "VIP · Gold",
				balance: "1 240 000 EUR",
			},
			articles: [
				article(
					"Алексей Воронцов",
					"customer",
					"telegram",
					"Добрый день, прошу поднять дневной лимит вывода до 30 000 EUR.",
					5 * 60,
				),
				article(
					"Ксения Орлова",
					"agent",
					"telegram",
					"Алексей, передала запрос VIP-менеджеру, ответим в течение часа.",
					50,
				),
			],
		},
		{
			id: "z4",
			number: "31052",
			title: "Документы на верификацию: паспорт не читается",
			state: "pending reminder",
			priority: 2,
			group: "KYC",
			owner: me,
			customer: { name: "Дарья Ким", email: "daria.kim@example.test" },
			channel: "email",
			tags: ["kyc", "документы"],
			createdAt: min(2 * 24 * 60),
			updatedAt: min(6 * 60),
			escalationAt: null,
			pendingUntil: min(-18 * 60),
			player: {
				login: "dasha_k",
				project: "Тестовый проект",
				segment: "Регулярный",
				balance: "780 EUR",
			},
			articles: [
				article(
					"Дарья Ким",
					"customer",
					"email",
					"Отправила фото паспорта ещё раз.",
					2 * 24 * 60,
				),
				article(
					"Мария Белова",
					"agent",
					"email",
					"Дарья, на фото блик на странице с данными. Пришлите, пожалуйста, снимок без вспышки.",
					6 * 60,
				),
			],
		},
		{
			id: "z5",
			number: "31049",
			title: "Ошибка 500 при открытии истории ставок",
			state: "open",
			priority: 2,
			group: "Тех. отдел",
			owner: "Игорь Демин",
			customer: { name: "Павел Гусев", email: "pavel.g@example.test" },
			channel: "web",
			tags: ["баг", "сайт"],
			createdAt: min(26 * 60),
			updatedAt: min(3 * 60),
			escalationAt: min(-5 * 60),
			pendingUntil: null,
			articles: [
				article(
					"Павел Гусев",
					"customer",
					"web",
					"История ставок не открывается, пишет Internal Server Error.",
					26 * 60,
				),
				article(
					"Игорь Демин",
					"agent",
					"note",
					"Воспроизвёл, баг в пагинации. Фикс в релизе завтра.",
					3 * 60,
				),
			],
		},
		{
			id: "z6",
			number: "31044",
			title: "Не начислен бонус за депозит",
			state: "pending close",
			priority: 1,
			group: "Поддержка L1",
			owner: "Айдар Нуриев",
			customer: { name: "Сергей Лебедев", email: "lebedev@example.test" },
			channel: "chat",
			tags: ["бонус"],
			createdAt: min(4 * 24 * 60),
			updatedAt: min(20 * 60),
			escalationAt: null,
			pendingUntil: min(-2 * 24 * 60),
			articles: [
				article(
					"Айдар Нуриев",
					"agent",
					"chat",
					"Бонус начислили вручную, проверьте баланс.",
					20 * 60,
				),
			],
		},
		{
			id: "z7",
			number: "31038",
			title: "Смена email в профиле",
			state: "closed",
			priority: 1,
			group: "Поддержка L1",
			owner: me,
			customer: { name: "Анна Фролова", email: "frolova@example.test" },
			channel: "phone",
			tags: ["профиль"],
			createdAt: min(6 * 24 * 60),
			updatedAt: min(5 * 24 * 60),
			escalationAt: null,
			pendingUntil: null,
			articles: [
				article(
					"Мария Белова",
					"agent",
					"phone",
					"Звонок: email изменён после проверки личности.",
					5 * 24 * 60,
				),
			],
		},
		{
			id: "z8",
			number: "31060",
			title: "Двойное списание при пополнении",
			state: "new",
			priority: 3,
			group: "Финансы",
			owner: null,
			customer: { name: "Тимур Ахмедов", email: "t.akhmedov@example.test" },
			channel: "email",
			tags: ["депозит"],
			createdAt: min(7),
			updatedAt: min(7),
			escalationAt: min(-23),
			pendingUntil: null,
			articles: [
				article(
					"Тимур Ахмедов",
					"customer",
					"email",
					"С карты списали 5 000 EUR два раза, на балансе только одно пополнение. Выписку прикладываю.",
					7,
				),
			],
		},
	];
}

const storageKey = "supportos-zammad-preview:v1";
const listeners = new Set<() => void>();
let cache: ZammadTicket[] | undefined;

export function zammadTickets(): ZammadTicket[] {
	if (cache) return cache;
	try {
		const stored = localStorage.getItem(storageKey);
		cache = stored ? (JSON.parse(stored) as ZammadTicket[]) : seed();
	} catch {
		cache = seed();
	}
	return cache;
}
function save(tickets: ZammadTicket[]) {
	cache = tickets;
	localStorage.setItem(storageKey, JSON.stringify(tickets));
	for (const listener of listeners) listener();
}
export function subscribeZammad(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
export function resetZammad() {
	localStorage.removeItem(storageKey);
	cache = undefined;
	save(seed());
}

export function updateZammadTicket(id: string, change: Partial<ZammadTicket>) {
	save(
		zammadTickets().map((ticket) =>
			ticket.id === id
				? { ...ticket, ...change, updatedAt: new Date().toISOString() }
				: ticket,
		),
	);
}

export function addArticle(
	id: string,
	body: string,
	internal: boolean,
	setState?: ZammadState,
) {
	const ticket = zammadTickets().find((item) => item.id === id);
	if (!ticket) return;
	updateZammadTicket(id, {
		state:
			setState ?? (ticket.state === "new" && !internal ? "open" : ticket.state),
		owner: ticket.owner ?? me,
		articles: [
			...ticket.articles,
			{
				id: crypto.randomUUID(),
				from: me,
				sender: "agent",
				type: internal ? "note" : ticket.channel,
				internal,
				body,
				at: new Date().toISOString(),
			},
		],
	});
}

export function createZammadTicket(input: {
	title: string;
	group: string;
	priority: ZammadPriority;
	customer: { name: string; email: string };
	body: string;
}) {
	const tickets = zammadTickets();
	const number = String(
		Math.max(...tickets.map((ticket) => Number(ticket.number))) + 1,
	);
	const now = new Date().toISOString();
	const ticket: ZammadTicket = {
		id: crypto.randomUUID(),
		number,
		title: input.title,
		state: "new",
		priority: input.priority,
		group: input.group,
		owner: me,
		customer: input.customer,
		channel: "email",
		tags: ["из SupportOS"],
		createdAt: now,
		updatedAt: now,
		escalationAt: new Date(Date.now() + 60 * 60_000).toISOString(),
		pendingUntil: null,
		articles: [
			{
				id: crypto.randomUUID(),
				from: me,
				sender: "agent",
				type: "email",
				internal: false,
				body: input.body,
				at: now,
			},
		],
	};
	save([ticket, ...tickets]);
	return ticket;
}

export type SyncEvent = {
	id: string;
	at: string;
	direction: "in" | "out";
	what: string;
	ok: boolean;
};
export const syncLog: SyncEvent[] = [
	{
		id: "s1",
		at: min(2),
		direction: "in",
		what: "#31060 новый тикет из почты, игрок найден по email",
		ok: true,
	},
	{
		id: "s2",
		at: min(7),
		direction: "out",
		what: "#31057 внутренняя заметка из SupportOS",
		ok: true,
	},
	{
		id: "s3",
		at: min(35),
		direction: "in",
		what: "#31059 ответ агента в Telegram",
		ok: true,
	},
	{
		id: "s4",
		at: min(61),
		direction: "in",
		what: "#31049 статус → open",
		ok: true,
	},
	{
		id: "s5",
		at: min(190),
		direction: "in",
		what: "Подпись X-Hub-Signature не совпала — событие отклонено",
		ok: false,
	},
];
