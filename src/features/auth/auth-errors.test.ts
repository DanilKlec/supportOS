import { describe, expect, it } from "vitest";
import { authErrorKind, authErrorMessage } from "./auth-errors";

describe("auth errors", () => {
	it("recognises Supabase codes and texts", () => {
		expect(
			authErrorKind({
				code: "email_not_confirmed",
				message: "Email not confirmed",
			}),
		).toBe("email_not_confirmed");
		expect(authErrorKind({ message: "Invalid login credentials" })).toBe(
			"invalid_credentials",
		);
		expect(authErrorKind({ code: "user_already_exists" })).toBe(
			"user_already_exists",
		);
		expect(authErrorKind({ code: "over_email_send_rate_limit" })).toBe(
			"email_rate_limit",
		);
		expect(authErrorKind(new TypeError("Failed to fetch"))).toBe("network");
		expect(authErrorKind({ message: "something else" })).toBeUndefined();
	});
	it("never shows raw English for known failures and keeps local messages", () => {
		expect(
			authErrorMessage({ message: "Invalid login credentials" }, "x"),
		).toBe("Неверная почта, логин или пароль.");
		expect(authErrorMessage(new Error("Пароли не совпадают"), "x")).toBe(
			"Пароли не совпадают",
		);
		expect(authErrorMessage(undefined, "Не удалось войти")).toBe(
			"Не удалось войти",
		);
	});
});
