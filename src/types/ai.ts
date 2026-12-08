export interface TranslateRequest {
	text: string;
	fromLanguage: string;
	toLanguage: string;
}

export interface TranslateResult {
	text: string;
	fromLanguage: string;
	toLanguage: string;
	model: string;
}
