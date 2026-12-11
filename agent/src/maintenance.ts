// A recreation holds the server unavailable for other operations until its
// files and container configuration agree again.
export const recreating = new Set<string>();
