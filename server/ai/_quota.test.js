import { afterEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ db: vi.fn() }));
vi.mock("../supabase-rest.js", () => ({ config: (env) => env, db: mock.db }));
import { aiQuotaLimits, takeAIQuota } from "./_quota.js";

afterEach(() => vi.resetAllMocks());

it("uses safe defaults and accepts positive whole-number overrides", () => {
	expect(aiQuotaLimits({})).toEqual({ perMinute: 20, perHour: 300 });
	expect(aiQuotaLimits({ AI_RATE_LIMIT_PER_MINUTE: "5", AI_RATE_LIMIT_PER_HOUR: "50" })).toEqual({ perMinute: 5, perHour: 50 });
	expect(aiQuotaLimits({ AI_RATE_LIMIT_PER_MINUTE: "0", AI_RATE_LIMIT_PER_HOUR: "1.5" })).toEqual({ perMinute: 20, perHour: 300 });
	expect(aiQuotaLimits({}, "test")).toEqual({ perMinute: 60, perHour: 300 });
});

it("counts the request for the user and lets it through when allowed", async () => {
	mock.db.mockResolvedValue({ allowed: true, retry_after: 0 });
	await expect(takeAIQuota("user-1", "composer", { AI_RATE_LIMIT_PER_MINUTE: "3" })).resolves.toBeUndefined();
	expect(mock.db).toHaveBeenCalledWith(expect.anything(), "rpc/supportos_ai_take_quota", { actor: "user-1", per_minute: 3, per_hour: 300 });
});

it("throws a 429 with the wait time when a window is full", async () => {
	mock.db.mockResolvedValue({ allowed: false, retry_after: 42 });
	await expect(takeAIQuota("user-1", "composer", {})).rejects.toMatchObject({ status: 429, code: "ai_rate_limited", retryAfter: 42, message: "Слишком много запросов к ИИ. Повторите через 42 с." });
	mock.db.mockResolvedValue({ allowed: false, retry_after: 1800 });
	await expect(takeAIQuota("user-1", "composer", {})).rejects.toMatchObject({ retryAfter: 1800, message: "Слишком много запросов к ИИ. Повторите через 30 мин." });
});

it("skips the limit only while the migration is not applied", async () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	mock.db.mockRejectedValue(Object.assign(new Error("missing"), { status: 502, storageStatus: 404, storageCode: "PGRST202" }));
	await expect(takeAIQuota("user-1", "composer", {})).resolves.toBeUndefined();
	expect(warn).toHaveBeenCalledOnce();
	mock.db.mockRejectedValue(Object.assign(new Error("storage down"), { status: 502, storageStatus: 500 }));
	await expect(takeAIQuota("user-1", "composer", {})).rejects.toThrow("storage down");
});
