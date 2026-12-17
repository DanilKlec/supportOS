import { generateGeminiJson, generateGeminiReply, getGeminiConfig } from "./_gemini.js";
import { generateOpenAIJson, generateOpenAIReply, getOpenAIConfig } from "./_openai.js";

function getRequestedProvider() {
	const configured = String(process.env.AI_PROVIDER ?? "")
		.trim()
		.toLowerCase();

	if (configured === "gemini" || configured === "openai") return configured;
	if (getOpenAIConfig().apiKey) return "openai";

	return "gemini";
}

export function getAIStatus() {
	const provider = getRequestedProvider();
	const config =
		provider === "openai" ? getOpenAIConfig() : getGeminiConfig();

	return {
		configured: Boolean(config.apiKey),
		model: config.model,
		provider,
	};
}

export async function generateAIReply(body) {
	const provider = getRequestedProvider();

	if (provider === "openai") return generateOpenAIReply(body);

	const result = await generateGeminiReply(body);
	return { ...result, provider: "gemini" };
}

/** JSON from the configured provider, for internal jobs such as the quality review. */
export async function generateAIJson(prompt, options) {
	return getRequestedProvider() === "openai"
		? generateOpenAIJson(prompt, options)
		: generateGeminiJson(prompt, options);
}
