/** Limits work across requests handled by the same server process. */
export function workPool(limit) {
	const waiting = [];
	let active = 0;
	return async (work) => {
		if (active < limit) active++;
		else await new Promise((resolve) => waiting.push(resolve));
		try {
			return await work();
		} finally {
			const next = waiting.shift();
			if (next) next();
			else active--;
		}
	};
}
