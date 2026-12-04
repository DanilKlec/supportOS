import { t } from "@/shared/i18n";

type AuthErrorLike = { code?: unknown; message?: unknown; status?: unknown };

/** Kind of a sign-in or sign-up failure, from Supabase Auth's error code or text. */
export function authErrorKind(error: unknown) {
	const { code, message } = (error ?? {}) as AuthErrorLike;
	const text = `${typeof code === "string" ? code : ""} ${typeof message === "string" ? message : ""}`;
	if (/email_not_confirmed|email not confirmed/i.test(text))
		return "email_not_confirmed";
	if (/invalid_credentials|invalid login credentials/i.test(text))
		return "invalid_credentials";
	if (/user_already_exists|already registered/i.test(text))
		return "user_already_exists";
	if (/email.*rate.*limit|over_email_send_rate_limit/i.test(text))
		return "email_rate_limit";
	if (/over_request_rate_limit|too many requests/i.test(text))
		return "request_rate_limit";
	if (/weak_password/i.test(text)) return "weak_password";
	if (/user_banned/i.test(text)) return "user_banned";
	if (/signup_disabled|signups not allowed/i.test(text))
		return "signup_disabled";
	if (/failed to fetch|networkerror|load failed/i.test(text)) return "network";
	return undefined;
}

/** Message for the agent instead of Supabase's raw English text. */
export function authErrorMessage(error: unknown, fallback: string) {
	switch (authErrorKind(error)) {
		case "email_not_confirmed":
			return t(
				"Почта ещё не подтверждена. Откройте письмо со ссылкой подтверждения или отправьте его ещё раз.",
			);
		case "invalid_credentials":
			return t("Неверная почта, логин или пароль.");
		case "user_already_exists":
			return t(
				"Аккаунт с этой почтой уже есть. Войдите или восстановите пароль.",
			);
		case "email_rate_limit":
			return t(
				"Достигнут лимит отправки писем. Если письмо подтверждения уже пришло, откройте его. Иначе попробуйте позже или обратитесь к администратору.",
			);
		case "request_rate_limit":
			return t("Слишком много попыток. Подождите минуту и попробуйте снова.");
		case "weak_password":
			return t(
				"Пароль слишком простой. Используйте 12 и более символов, не повторяйте пароли с других сайтов.",
			);
		case "user_banned":
			return t("Доступ к аккаунту отключён. Обратитесь к администратору.");
		case "signup_disabled":
			return t(
				"Регистрация закрыта. Попросите администратора отправить приглашение.",
			);
		case "network":
			return t(
				"Нет соединения с сервером входа. Проверьте интернет и попробуйте снова.",
			);
	}
	const { message } = (error ?? {}) as AuthErrorLike;
	return typeof message === "string" && message ? message : fallback;
}
