/**
 * Rendering our own React elements inside Steam's UI, as if they were part of it.
 *
 * Some of Steam's components cannot be patched (MobX observers, Vite builds where the code to patch looks
 * different), so a few things are rendered in a root of ours placed inside Steam's markup. On its own such a root
 * sees none of Steam's React contexts, which in Big Picture leaves it outside the controller's focus tree: the D-pad
 * skips it. Wrapping it in the same providers the surrounding Steam elements see puts it into that tree.
 */

/** The React fiber of a DOM element rendered by Steam */
export function fiberOf(el: Element | null | undefined): any {
	if (!el) return null;
	const key = Object.keys(el).find(k => k.startsWith('__reactFiber$'));
	return key ? (el as any)[key] : null;
}

/**
 * The context providers above a fiber, outermost first, with their values.
 *
 * `from` is where the walk starts; it is skipped itself. Start above a Steam component whose inside should not be
 * shared: the providers inside it (its own focus node among them) would put our element inside it instead of beside it.
 */
export function providersAbove(from: any): Array<{ type: any; value: any }> {
	const found: Array<{ type: any; value: any }> = [];
	for (let fiber = from?.return; fiber; fiber = fiber.return) {
		const type = fiber.type;
		// React 18: a provider's type is { $$typeof, _context }; React 19: the context itself, which has Provider
		if (type && typeof type === 'object' && (type._context || type.Provider === type) && fiber.memoizedProps && 'value' in fiber.memoizedProps) {
			found.push({ type, value: fiber.memoizedProps.value });
		}
	}
	return found.reverse();
}

/** Wraps an element in providers, outermost first */
export function withProviders(element: any, providers: Array<{ type: any; value: any }>): any {
	const React = (window as any).SP_REACT;
	for (let i = providers.length - 1; i >= 0; i--) element = React.createElement(providers[i].type, { value: providers[i].value }, element);
	return element;
}
