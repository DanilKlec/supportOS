import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	ArrowRight,
	BookOpen,
	Eye,
	EyeOff,
	Headphones,
	Layers3,
	LoaderCircle,
	ShieldCheck,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { safeAuthRedirect } from "@/app/auth-redirect";
import {
	AmbientBackground,
	AmbientMotionButton,
} from "@/components/brand/AmbientBackground";
import { GoogleIcon } from "@/components/brand/GoogleIcon";
import { SupportOSLogo } from "@/components/brand/SupportOSLogo";
import { authErrorKind, authErrorMessage } from "@/features/auth/auth-errors";
import { PasswordForm } from "@/features/auth/PasswordForm";
import { supabaseService } from "@/services/supabase.service";
import { useAuthStore } from "@/store/auth.store";
import { t } from "@/shared/i18n";

export const Route = createFileRoute("/login")({
	validateSearch: (search: Record<string, unknown>) => ({
		redirect: safeAuthRedirect(search.redirect),
		invite:
			search.invite === "1" || search.invite === 1
				? "1"
				: search.invite === "done"
					? "done"
					: undefined,
	}),
	component: LoginPage,
});
export function LoginPage() {
	const navigate = useNavigate();
	const { redirect, invite } = Route.useSearch();
	const session = useAuthStore((state) => state.session);
	const loading = useAuthStore((state) => state.loading);
	const authError = useAuthStore((state) => state.error);
	const passwordRecovery = useAuthStore((state) => state.passwordRecovery);
	useEffect(() => {
		if (
			session?.authVerified &&
			!loading &&
			!passwordRecovery &&
			invite !== "1"
		)
			void navigate({ href: safeAuthRedirect(redirect), replace: true });
	}, [session, loading, redirect, navigate, passwordRecovery, invite]);
	const [register, setRegister] = useState(false);
	const [recovery, setRecovery] = useState(false);
	const [confirmation, setConfirmation] = useState("");
	const [message, setMessage] = useState(
		invite === "done" ? t("Пароль установлен. Войдите в SupportOS.") : "",
	);
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [showPassword, setShowPassword] = useState(false);
	const [unconfirmed, setUnconfirmed] = useState(false);
	async function resendConfirmation() {
		setBusy(true);
		try {
			await supabaseService.resendSignupConfirmation(email);
			setUnconfirmed(false);
			setError("");
			setMessage(t("Письмо подтверждения отправлено ещё раз. Проверьте почту, включая «Спам»."));
		} catch (error) {
			setError(authErrorMessage(error, t("Не удалось отправить письмо")));
		} finally {
			setBusy(false);
		}
	}
	const enabled = supabaseService.isConfigured();
	async function submit(event: FormEvent) {
		event.preventDefault();
		setError("");
		setUnconfirmed(false);
		useAuthStore.getState().setError(undefined);
		setBusy(true);
		try {
			if (register) {
				if (password !== confirmation) throw new Error(t("Пароли не совпадают"));
				if (password.length < 12 || password.length > 128)
					throw new Error(t("Пароль должен содержать от 12 до 128 символов"));
				const next = await supabaseService.signUp(email, password);
				setPassword("");
				setConfirmation("");
				if (!next)
					setMessage(
						t("Проверьте почту и подтвердите регистрацию по ссылке в письме. Роли и доступ назначит администратор."),
					);
				return;
			}
			await supabaseService.signIn(email, password);
			setPassword("");
		} catch (error) {
			setUnconfirmed(authErrorKind(error) === "email_not_confirmed");
			setError(authErrorMessage(error, t("Не удалось войти")));
		} finally {
			setBusy(false);
		}
	}
	if (invite === "1" && !loading && !passwordRecovery)
		return (
			<div className="min-h-screen bg-background px-6 py-16 text-foreground">
				<section className="mx-auto max-w-lg space-y-4 rounded-xl border border-border bg-surface p-6">
					<h2 className="text-xl font-semibold">
						{t("Ссылка приглашения недоступна")}
					</h2>
					<p className="text-sm text-muted">
						{t("Если почта уже подтверждена, войдите в SupportOS или воспользуйтесь восстановлением пароля. Для нового приглашения обратитесь к администратору.")}
					</p>
					<a className="ui-button inline-flex" href="/login">
						{t("Перейти ко входу")}
					</a>
				</section>
			</div>
		);
	if (recovery) return <PasswordForm recovery onBack={() => setRecovery(false)} />;
	return (
		<div className="login-scene auth-surface">
			<AmbientBackground />
			<header className="relative z-10 flex items-center gap-3 px-6 py-7 sm:px-10 lg:px-14">
				<SupportOSLogo className="h-9 w-9" />
				<span className="text-lg font-semibold tracking-tight">
					SupportOS<span className="text-blue-400">.</span>
				</span>
				<span className="ml-auto hidden text-xs tracking-wide text-zinc-400 sm:block">
					{t("РАБОЧЕЕ ПРОСТРАНСТВО КОМАНДЫ")}
				</span>
			</header>
			<div className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 items-center gap-12 px-6 py-10 md:grid-cols-2 lg:gap-24 lg:py-16">
				<section className="hidden md:block">
					<span className="mb-7 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-zinc-300">
						<span className="h-1.5 w-1.5 rounded-full bg-blue-400" /> {t("Единая среда поддержки")}
					</span>
					<h1 className="login-headline max-w-lg text-5xl font-semibold leading-[1.12] tracking-tight lg:text-6xl">
						{t("Поддержка.")}
						<br />
						<span className="text-zinc-400">{t("В полном фокусе.")}</span>
					</h1>
					<p className="mt-6 max-w-sm text-base leading-7 text-zinc-400">
						{t("Знания, точные ответы и рабочие инструменты — рядом, когда они нужны.")}
					</p>
					<div className="mt-10 grid gap-3">
						{[
							{
								icon: BookOpen,
								title: t("Общая база знаний"),
								text: t("Бинды и информация для всей команды"),
							},
							{
								icon: Headphones,
								title: t("Инструменты поддержки"),
								text: t("Бонусы, почты проектов и AI-помощник"),
							},
							{
								icon: Layers3,
								title: t("Ваше рабочее пространство"),
								text: t("Разделы и возможности по вашей роли"),
							},
						].map(({ icon: Icon, title, text }) => (
							<div
								key={title}
								className="login-feature flex items-center gap-4"
							>
								<span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] text-zinc-300">
									<Icon size={20} />
								</span>
								<div>
									<h2 className="text-sm font-medium text-zinc-200">{title}</h2>
									<p className="mt-1 text-xs text-zinc-400">{text}</p>
								</div>
							</div>
						))}
					</div>
				</section>
				<section className="login-card mx-auto w-full max-w-md rounded-3xl border border-white/10 p-7 shadow-2xl sm:p-10">
					<span className="mb-7 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-zinc-300">
						<ShieldCheck size={23} />
					</span>
					<p className="mb-3 text-[11px] font-medium uppercase tracking-[.22em] text-zinc-400">
						{t("Ваше рабочее пространство")}
					</p>
					<h2 className="text-3xl font-semibold tracking-tight">
						{register ? t("Регистрация") : t("С возвращением")}
					</h2>
					<p className="mt-3 text-sm leading-6 text-zinc-400">
						{register
							? t("Создайте аккаунт с рабочей почтой или войдите через Google.")
							: t("Войдите в свой аккаунт SupportOS,")}
						<br />
						{register
							? t("Роли и доступ назначит администратор после проверки.")
							: t("чтобы продолжить работу.")}
					</p>
					<div
						className="mt-5 grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-white/5 p-1"
						role="group"
						aria-label={t("Вход или регистрация")}
					>
						<button
							type="button"
							className="login-mode-button"
							disabled={busy}
							aria-pressed={!register}
							onClick={() => {
								setRegister(false);
								setError("");
								setMessage("");
								setPassword("");
								setConfirmation("");
							}}
						>
							{t("Вход")}
						</button>
						<button
							type="button"
							className="login-mode-button"
							disabled={busy}
							aria-pressed={register}
							onClick={() => {
								setRegister(true);
								setError("");
								setMessage("");
								setPassword("");
							}}
						>
							{t("Регистрация")}
						</button>
					</div>
					<button
						type="button"
						className="auth-button mt-6 inline-flex w-full items-center justify-center gap-3 border border-white/20 text-white"
						disabled={!enabled || busy}
						onClick={() => {
							setBusy(true);
							setError("");
							void supabaseService
								.signInWithGoogle(redirect)
								.catch((e: unknown) =>
									setError(
										e instanceof Error
											? e.message
											: t("Не удалось войти через Google"),
									),
								)
								.finally(() => setBusy(false));
						}}
					>
						<GoogleIcon />
						{register
							? t("Зарегистрироваться через Google")
							: t("Войти через Google")}
					</button>
					{message && (
						<output className="mt-4 block text-sm text-zinc-300">
							{message}
						</output>
					)}
					<form onSubmit={submit} className="mt-8 space-y-5">
						{!enabled && (
							<p
								role="alert"
								className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-amber-200"
							>
								{t("Вход ещё не настроен. Обратитесь к администратору.")}
							</p>
						)}
						{(error || authError) && (
							<p
								role="alert"
								className="rounded-xl border border-red-400/20 bg-red-400/5 p-3 text-sm text-red-300"
							>
								{error || authError}
								{unconfirmed && error && (
									<button
										type="button"
										className="mt-2 block font-medium underline"
										disabled={busy}
										onClick={() => void resendConfirmation()}
									>
										{t("Отправить письмо ещё раз")}
									</button>
								)}
							</p>
						)}
						<label className="block text-sm font-medium text-zinc-300">
							{register ? t("Рабочая почта") : t("Почта или логин")}
							<input
								type={register ? "email" : "text"}
								autoComplete="username"
								autoCapitalize="none"
								spellCheck={false}
								required
								value={email}
								onChange={(e) => setEmail(e.target.value)}
								disabled={!enabled || busy}
								placeholder={
									register ? "name@company.com" : t("Логин или name@company.com")
								}
								maxLength={320}
								className="login-input mt-2"
							/>
						</label>
						<div>
							<label
								htmlFor="login-password"
								className="block text-sm font-medium text-zinc-300"
							>
								{t("Пароль")}
							</label>
							<div className="relative mt-2">
								<input
									id="login-password"
									type={showPassword ? "text" : "password"}
									autoComplete={register ? "new-password" : "current-password"}
									minLength={register ? 12 : undefined}
									required
									value={password}
									onChange={(e) => setPassword(e.target.value)}
									disabled={!enabled || busy}
									placeholder={t("Введите пароль")}
									className="login-input pr-12"
								/>
								<button
									type="button"
									aria-label={
										showPassword ? t("Скрыть пароль") : t("Показать пароль")
									}
									aria-pressed={showPassword}
									onClick={() => setShowPassword((v) => !v)}
									className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-200"
								>
									{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
								</button>
							</div>
						</div>
						{register && (
							<label className="block text-sm text-zinc-300">
								{t("Повторите пароль")}
								<input
									className="login-input mt-2"
									type="password"
									autoComplete="new-password"
									required
									minLength={12}
									value={confirmation}
									onChange={(e) => setConfirmation(e.target.value)}
									disabled={busy || !enabled}
								/>
								<span className="mt-2 block text-xs text-muted">
									{t("Не менее 12 символов.")}
								</span>
							</label>
						)}
						<button
							type="submit"
							disabled={!enabled || busy}
							className="login-submit auth-button flex h-13 w-full items-center justify-center gap-3 rounded-xl text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
						>
							{busy ? (
								<LoaderCircle size={18} className="animate-spin" />
							) : null}
							{busy
								? register
									? t("Отправляем…")
									: t("Входим…")
								: register
									? t("Отправить заявку")
									: t("Войти в пространство")}
							{!busy && <ArrowRight size={17} />}
						</button>
					</form>
					<p className="mt-7 border-t border-white/10 pt-6 text-center text-xs leading-5 text-zinc-500">
						<button
							type="button"
							className="text-zinc-400 hover:text-white"
							onClick={() => {
								setPassword("");
								setConfirmation("");
								setRecovery(true);
							}}
						>
							{t("Забыли пароль? Восстановить по почте")}
						</button>
					</p>
				</section>
			</div>
			<footer className="relative z-10 flex flex-wrap items-center justify-center gap-4 px-6 py-6 text-center text-xs text-zinc-400">
				<span>{t("SupportOS · Пространство для качественной поддержки")}</span>
				<a href="/2fa.html" target="_blank" rel="noopener" className="underline underline-offset-4 hover:text-white">{t("Как настроить 2FA")}</a>
				<AmbientMotionButton />
			</footer>
		</div>
	);
}
