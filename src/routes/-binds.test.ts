import { expect, it } from "vitest";
import { Route } from "./binds";

it("reads the category from the URL without a schema library", () => {
	const validate = Route.options.validateSearch as (
		search: Record<string, unknown>,
	) => { categoryId?: string };

	expect(validate({ categoryId: "c-1" })).toEqual({ categoryId: "c-1" });
	expect(validate({ categoryId: 42 })).toEqual({ categoryId: "42" });
	expect(validate({})).toEqual({ categoryId: undefined });
});
