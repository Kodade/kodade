(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ ??= {};

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
