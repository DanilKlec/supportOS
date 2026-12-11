import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	ExternalLink,
	Image,
	KeyRound,
	Plus,
	Search,
	ShieldCheck,
	TriangleAlert,
	Users,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, EmptyState, ErrorState, LoadingState } from "@/components/ui";
import { Panel } from "@/features/operations/OperationsWorkspace";
import {
	type Mailbox,
	type MailboxIcon,
	mailService,
} from "@/services/mail.service";
import { useAuthStore } from "@/store/auth.store";
import { MailAccessEditor } from "./MailAccessEditor";
import { MailAccessGroups } from "./MailAccessGroups";
import { MailboxIconFields, MailboxMark } from "./MailboxIcon";
import "./mail.css";
import { localeTag, t } from "@/shared/i18n";
import { ErrorToast } from "@/shared/errors/error-toasts";

const oauthSessionKey = "supportos:mail:oauth";

/** Google's own password page, opened in the right account. SupportOS never sees mailbox passwords. */
export const googlePasswordUrl = (address: string) =>
	`https://accounts.google.com/AccountChooser?${new URLSearchParams({
		Email: address,
		continue: "https://myaccount.google.com/signinoptions/password",
	})}`;
type MailDialogMode = "connect" | "access" | "icon";
type PendingMailOAuth = { state: string; icon?: MailboxIcon | null };

function readPendingOAuth(value: string | null): PendingMailOAuth | undefined {
	if (!value) return;
	if (!value.startsWith("{")) return { state: value };
	try {
		return JSON.parse(value);
	} catch {
		return;
	}
}

export function MailboxSettings({ oauthReturn }: { oauthReturn: string }) {
	const client = useQueryClient();
	const navigate = useNavigate();
	const userId = useAuthStore((state) => state.session?.user.id);
	const [search, setSearch] = useState("");
	const [department, setDepartment] = useState("");
	const [dialog, setDialog] = useState<{
		mode: MailDialogMode;
		box?: Mailbox;
	}>();
	const [returnError, setReturnError] = useState("");
	const handledReturn = useRef("");
	const list = useQuery({
		queryKey: ["mail", "list", userId],
		queryFn: ({ signal }) => mailService.list(signal),
		staleTime: 15_000,
	});
	const { mutate: finishOAuth, ...finish } = useMutation({
		mutationFn: ({ code, state, icon }: PendingMailOAuth & { code: string }) =>
			mailService.finish(code, state, icon),
		onSuccess: async (box) => {
			const queryKey = ["mail", "list", userId];
			await client.cancelQueries({ queryKey, exact: true });
			client.setQueryData<Awaited<ReturnType<typeof mailService.list>>>(
				queryKey,
				(current) =>
					current && {
						...current,
						mailboxes: [
							...current.mailboxes.filter(({ id }) => id !== box.id),
							{ ...current.mailboxes.find(({ id }) => id === box.id), ...box },
						].sort((a, b) => a.address.localeCompare(b.address)),
					},
			);
			void client.invalidateQueries({ queryKey: ["mail"] });
		},
	});
	useEffect(() => {
		if (!userId || !oauthReturn || handledReturn.current === oauthReturn)
			return;
		handledReturn.current = oauthReturn;
		void navigate({ to: "/admin", hash: "mailboxes", replace: true });
		const params = new URLSearchParams(oauthReturn);
		const code = params.get("mail_code");
		const pending = readPendingOAuth(sessionStorage.getItem(oauthSessionKey));
		sessionStorage.removeItem(oauthSessionKey);
		if (
			!code ||
			!pending?.state ||
			pending.state !== params.get("mail_state")
		) {
			setReturnError(
				t(
					"Подключение не завершено. Нажмите «Подключить Gmail», чтобы повторить вход.",
				),
			);
			return;
		}
		setReturnError("");
		finishOAuth({ code, ...pending });
	}, [userId, oauthReturn, navigate, finishOAuth]);

	const boxes = list.data?.mailboxes ?? [];
	const query = search.trim().toLowerCase();
	const departments = list.data?.departments ?? [];
	const departmentNames = new Map(
		departments.map(({ id, name }) => [id, name]),
	);
	const results = boxes.filter(
		({ address, department_id }) =>
			address.toLowerCase().includes(query) &&
			(!department ||
				(department === "none"
					? !department_id || !departmentNames.has(department_id)
					: department_id === department)),
	);
	const canConnect = list.data?.configured === true && list.data.admin;
	const broken = boxes.filter(({ auth_status }) => auth_status === "reconnect");
	const health = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: () => mailService.healthCheck(),
		onSuccess: () =>
			void client.invalidateQueries({ queryKey: ["mail", "list"] }),
	});
	return (
		<div className="ops-stack min-w-0">
			<ErrorToast message={(returnError || finish.error) ? returnError || finish.error?.message : undefined} />
			{finish.isPending && <LoadingState message={t("Подключаем Gmail…")} />}
			{finish.data && canConnect && (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-3">
					<output className="min-w-0 break-words text-sm">
						{t("Подключён ящик")} {finish.data.address}
					</output>
					<Button
						size="small"
						onClick={() => setDialog({ mode: "access", box: finish.data })}
					>
						{t("Настроить доступ")}
					</Button>
				</div>
			)}
			<Panel
				title={
					list.data?.configured
						? t("Подключённые ящики · {length}", { length: boxes.length })
						: t("Подключённые ящики")
				}
				aside={
					canConnect && (
						<div className="flex flex-wrap gap-2">
							{boxes.length > 0 && (
								<Button
									loading={health.isPending}
									title={t(
										"Спросить Google, работает ли доступ к каждому ящику",
									)}
									onClick={() => health.mutate()}
								>
									<ShieldCheck size={16} aria-hidden="true" />{" "}
									{t("Проверить ящики")}
								</Button>
							)}
							<Button
								variant="primary"
								loading={finish.isPending}
								onClick={() => {
									setReturnError("");
									finish.reset();
									setDialog({ mode: "connect" });
								}}
							>
								<Plus size={16} aria-hidden="true" /> {t("Подключить Gmail")}
							</Button>
						</div>
					)
				}
			>
				<div className="p-4">
					{health.data && (
						<output className="mb-3 block text-sm">
							{health.data.mailboxes.every(
								({ auth_status }) => auth_status === "ok",
							)
								? t("Все ящики работают: {length}.", {
										length: health.data.mailboxes.length,
									})
								: t(
										"Проверено ящиков: {length}. Нужно переподключить: {length2}. Проверить повторно: {unknown}.",
										{
											length: health.data.mailboxes.length,
											length2: health.data.mailboxes.filter(
												({ auth_status }) => auth_status === "reconnect",
											).length,
											unknown: health.data.mailboxes.filter(
												({ auth_status }) => auth_status === "unknown",
											).length,
										},
									)}
						</output>
					)}
					<ErrorToast message={health.error ? health.error.message : undefined} />
					{canConnect && broken.length > 0 && (
						<div role="alert" className="mail-auth-alert">
							<TriangleAlert size={16} aria-hidden="true" />
							<p>
								{t("Google закрыл доступ к")}{" "}
								{broken.length === 1
									? t("ящику")
									: t("{length} ящикам", { length: broken.length })}
								{t(
									". Так бывает после смены пароля, сброса или включения 2FA, или если разрешение SupportOS удалили в аккаунте Google. Нажмите «Переподключить» и войдите в ящик заново.",
								)}
							</p>
						</div>
					)}
					{list.isPending ? (
						<LoadingState message={t("Загружаем почтовые ящики…")} />
					) : list.error ? (
						<ErrorState
							title={t("Не удалось загрузить ящики")}
							description={list.error.message}
							onRetry={() => void list.refetch()}
							retrying={list.isFetching}
						/>
					) : !list.data?.configured ? (
						<EmptyState
							title={t("Подключение Gmail ожидает настройки")}
							description={t(
								"Для добавления ящиков нужны настройки Google OAuth на сервере.",
							)}
						/>
					) : boxes.length === 0 ? (
						<EmptyState
							title={t("Нет подключённых ящиков")}
							description={t(
								"Подключите первый рабочий адрес, чтобы выдать сотрудникам доступ.",
							)}
						/>
					) : (
						<>
							<div className="flex flex-wrap items-center gap-2">
								<label className="relative block w-full max-w-sm">
									<span className="sr-only">{t("Найти почтовый ящик")}</span>
									<Search
										className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
										size={16}
										aria-hidden="true"
									/>
									<input
										type="search"
										className="ui-input w-full pl-9"
										value={search}
										onChange={(event) => setSearch(event.target.value)}
										placeholder={t("Найти по адресу")}
									/>
								</label>
								{departments.length > 0 && (
									<label className="block">
										<span className="sr-only">{t("Отдел")}</span>
										<select
											className="ui-input"
											value={department}
											onChange={(event) => setDepartment(event.target.value)}
										>
											<option value="">{t("Все отделы")}</option>
											{departments.map(({ id, name }) => (
												<option key={id} value={id}>
													{name}
												</option>
											))}
											<option value="none">{t("Без отдела")}</option>
										</select>
									</label>
								)}
								<span className="text-sm text-muted">
									{results.length === boxes.length
										? t("Ящиков: {length}", { length: boxes.length })
										: t("Показано {length} из {length2}", {
												length: results.length,
												length2: boxes.length,
											})}
								</span>
							</div>
							{results.length === 0 ? (
								<p className="py-4 text-sm text-muted">
									{t("Ящики не найдены. Измените поиск или отдел.")}
								</p>
							) : (
								<>
									<p className="mt-3 text-sm text-muted">
										{t(
											"SupportOS не хранит пароли ящиков: вход идёт через Google. Чтобы сменить пароль, нажмите «Пароль» у ящика и смените его в Google, затем «Переподключить» и войдите заново. Чтобы подключить другой аккаунт, нажмите «Переподключить» и выберите его.",
										)}
									</p>
									<ul
										aria-label={t("Подключённые ящики")}
										className="mt-3 divide-y divide-border"
									>
										{results.map((box) => (
											<li
												key={box.id}
												className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
											>
												<div className="flex min-w-0 flex-1 basis-full items-center gap-3 sm:basis-64">
													<MailboxMark address={box.address} icon={box.icon} />
													<span
														className="min-w-0 truncate text-sm font-medium"
														title={box.address}
													>
														{box.address}
													</span>
													{box.department_id &&
														departmentNames.has(box.department_id) && (
															<span className="mail-department-badge">
																{departmentNames.get(box.department_id)}
															</span>
														)}
													{box.auth_status === "reconnect" && (
														<span
															className="mail-auth-badge"
															title={
																box.auth_failed_at
																	? t("Доступ закрыт {value}", {
																			value: new Date(
																				box.auth_failed_at,
																			).toLocaleString(localeTag()),
																		})
																	: undefined
															}
														>
															{t("Нужно переподключить")}
														</span>
													)}
												</div>
												{canConnect && (
													<div className="flex flex-wrap gap-2">
														<Button
															size="small"
															aria-label={t("Настроить значок {address}", {
																address: box.address,
															})}
															onClick={() => setDialog({ mode: "icon", box })}
														>
															<Image size={14} aria-hidden="true" />{" "}
															{t("Значок")}
														</Button>
														<Button
															size="small"
															aria-label={t("Доступ к {address}", {
																address: box.address,
															})}
															onClick={() => setDialog({ mode: "access", box })}
														>
															<Users size={14} aria-hidden="true" />{" "}
															{t("Доступ")}
														</Button>
														<a
															className="ui-button ui-button--ghost ui-button--small"
															href={googlePasswordUrl(box.address)}
															target="_blank"
															rel="noreferrer"
															aria-label={t(
																"Сменить пароль {address} в Google",
																{
																	address: box.address,
																},
															)}
															title={t(
																"Пароль меняется в аккаунте Google. После смены нажмите «Переподключить».",
															)}
														>
															<KeyRound size={14} aria-hidden="true" />{" "}
															{t("Пароль")}
															<ExternalLink size={12} aria-hidden="true" />
														</a>
														<Button
															size="small"
															variant={
																box.auth_status === "reconnect"
																	? "primary"
																	: "ghost"
															}
															aria-label={t("Переподключить {address}", {
																address: box.address,
															})}
															onClick={() =>
																setDialog({ mode: "connect", box })
															}
														>
															{t("Переподключить")}
														</Button>
													</div>
												)}
											</li>
										))}
									</ul>
								</>
							)}
						</>
					)}
				</div>
			</Panel>
			{canConnect && <MailAccessGroups />}
			{dialog && canConnect && (
				<MailAdministration
					key={`${dialog.mode}:${dialog.box?.id ?? ""}`}
					{...dialog}
					onClose={() => setDialog(undefined)}
				/>
			)}
		</div>
	);
}

function MailAdministration({
	box,
	mode,
	onClose,
}: {
	box?: Mailbox;
	mode: MailDialogMode;
	onClose: () => void;
}) {
	const client = useQueryClient();
	const userId = useAuthStore((state) => state.session?.user.id);
	const modal = useRef<HTMLDialogElement>(null);
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		const element = modal.current;
		element?.showModal();
		input.current?.focus();
		return () => element?.close();
	}, []);
	const [address, setAddress] = useState(box?.address ?? "");
	const [icon, setIcon] = useState<MailboxIcon | null>(box?.icon ?? null);
	const [preparingIcon, setPreparingIcon] = useState(false);
	const connect = useMutation({
		mutationFn: async () => {
			const { url, state } = await mailService.start(address.trim());
			sessionStorage.setItem(oauthSessionKey, JSON.stringify({ state, icon }));
			window.location.assign(url);
		},
	});
	const saveIcon = useMutation({
		mutationFn: () => mailService.setIcon(box?.id ?? "", icon),
		onSuccess: async (saved) => {
			const queryKey = ["mail", "list", userId];
			await client.cancelQueries({ queryKey, exact: true });
			client.setQueryData<Awaited<ReturnType<typeof mailService.list>>>(
				queryKey,
				(current) =>
					current && {
						...current,
						mailboxes: current.mailboxes.map((item) =>
							item.id === saved.id ? saved : item,
						),
					},
			);
			void client.invalidateQueries({ queryKey, exact: true });
			onClose();
		},
	});
	const busy = connect.isPending || saveIcon.isPending || preparingIcon;
	const title =
		mode === "icon"
			? t("Значок ящика")
			: mode === "access"
				? t("Доступ к ящику")
				: box
					? t("Переподключить Gmail")
					: t("Подключить Gmail");
	const error = mode === "icon" ? saveIcon.error : connect.error;
	return (
		<dialog
			ref={modal}
			className="mail-modal mail-admin-dialog"
			aria-label={mode === "connect" ? t("Подключение Gmail") : title}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
		>
			<header className="mail-modal-heading">
				<div>
					<h2>{title}</h2>
					{mode !== "connect" && <p>{box?.address}</p>}
				</div>
				<button
					type="button"
					className="mail-icon"
					aria-label={t("Закрыть настройки почты")}
					onClick={onClose}
				>
					<X size={17} />
				</button>
			</header>
			{mode !== "access" ? (
				<form
					className="mail-admin-body"
					onSubmit={(event) => {
						event.preventDefault();
						if (busy) return;
						if (mode === "icon") saveIcon.mutate();
						else connect.mutate();
					}}
				>
					{mode === "connect" && (
						<label className="mail-field">
							{t("Рабочий адрес")}
							<input
								ref={input}
								type="email"
								required
								readOnly={Boolean(box)}
								maxLength={254}
								value={address}
								onChange={(event) => setAddress(event.target.value)}
								placeholder="support@example.com"
							/>
						</label>
					)}
					<MailboxIconFields
						address={address}
						value={icon}
						update={setIcon}
						busy={busy}
						setBusy={setPreparingIcon}
					/>
					{mode === "connect" && (
						<p className="mail-muted">
							{t(
								"Войдите в рабочий ящик на странице Google. Если Google запросит двухэтапную проверку (2FA), администратор вводит код или подтверждает вход там же.",
							)}
						</p>
					)}
					<ErrorToast message={error ? error.message : undefined} />
					<button
						type="submit"
						className="mail-button self-start"
						data-primary="true"
						disabled={busy}
					>
						{mode === "icon" ? (
							t("Сохранить значок")
						) : (
							<>
								<ExternalLink size={15} /> {t("Продолжить в Google")}
							</>
						)}
					</button>
				</form>
			) : (
				box && <MailAccessEditor box={box.id} />
			)}
		</dialog>
	);
}
