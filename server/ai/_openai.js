import OpenAI from "openai";

import { buildSupportPrompt } from "./_prompt.js";

const DEFAULT_MODEL = "gpt-5.6-luna";

export function getOpenAIConfig() {
	return {
		apiKey: String(process.env.OPENAI_API_KEY ?? "").trim(),
		model: String(process.env.OPENAI_MODEL ?? DEFAULT_MODEL).trim(),
	};
}

export async function generateOpenAIReply(body) {
	const { apiKey, model } = getOpenAIConfig();

	if (!apiKey) {
		/** @type {Error & { status?: number, details?: unknown }} */
		const error = new Error(
			"OpenAI is not configured. Add OPENAI_API_KEY in Vercel.",
		);
		error.status = 503;
		throw error;
	}

	const client = new OpenAI({ apiKey });
	let response;

	try {
		response = await client.responses.create({
			model,
			input: buildSupportPrompt(body),
			max_output_tokens: body.responseStyle === "expanded-bind" ? 1_200 : 700,
			store: false,
			text: { verbosity: "low" },
		});
	} catch (cause) {
		/** @type {Error & { status?: number, details?: unknown }} */
		const error = new Error(
			cause instanceof Error ? cause.message : "OpenAI request failed",
		);
		error.status = cause?.status === 429 ? 429 : 502;
		throw error;
	}
	const text = response.output_text?.trim() ?? "";

	if (!text) {
		/** @type {Error & { status?: number, details?: unknown }} */
		const error = new Error("OpenAI returned an empty answer");
		error.status = 502;
		throw error;
	}

	return { text, model, provider: "openai" };
}

/** Plain generation for internal jobs (quality review): the prompt as is, JSON out. */
export async function generateOpenAIJson(prompt, { maxTokens = 900 } = {}) {
	const { apiKey, model } = getOpenAIConfig();
	if (!apiKey) throw Object.assign(new Error("OpenAI is not configured"), { status: 503 });
	const client = new OpenAI({ apiKey, timeout: 40_000 });
	let response;
	try {
		response = await client.responses.create({
			model,
			input: prompt,
			max_output_tokens: maxTokens,
			store: false,
			text: { format: { type: "json_object" } },
		});
	} catch (cause) {
		throw Object.assign(new Error(cause instanceof Error ? cause.message : "OpenAI request failed"), {
			status: cause?.status === 429 ? 429 : 502,
		});
	}
	const text = response.output_text?.trim() ?? "";
	if (!text) throw Object.assign(new Error("OpenAI returned an empty answer"), { status: 502 });
	return { text, model, provider: "openai" };
}
