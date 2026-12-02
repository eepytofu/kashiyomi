import { onDictionaryChange } from "../dictionary.ts";

const disposers: (() => void)[] = [];
const dictionaryPainters = new Set<() => void>();

export function paintWithDictionary(paint: () => void): void {
  paint();
  dictionaryPainters.add(paint);
  onPanelTeardown(() => dictionaryPainters.delete(paint));
}

export function watchPanelLifecycle(root: HTMLElement): void {
  let mounted = false;
  let unsubscribe: (() => void) | undefined;
  const observer = new MutationObserver(watch);
  const paint = () => {
    for (const update of dictionaryPainters) update();
  };
  function watch(): void {
    observer.disconnect();
    if (!root.isConnected) {
      if (mounted) teardownPanel();
      else observer.observe(document.body, { childList: true, subtree: true });
      return;
    }
    mounted = true;
    // BetterNCM keeps the panel connected when it closes the manager.
    const manager = root.closest(".better-ncm-manager");
    const visible = !manager || manager.classList.contains("ncmm-show");
    if (visible && !unsubscribe) {
      unsubscribe = onDictionaryChange(paint);
      paint();
    } else if (!visible && unsubscribe) {
      unsubscribe();
      unsubscribe = undefined;
    }
    for (let parent = root.parentNode; parent !== null; parent = parent.parentNode) {
      observer.observe(parent, parent === manager
        ? { childList: true, attributes: true, attributeFilter: ["class"] }
        : { childList: true });
    }
  }
  onPanelTeardown(() => {
    observer.disconnect();
    unsubscribe?.();
  });
  watch();
}

/** Register work to undo when the panel is rebuilt or closed. */
export function onPanelTeardown(dispose: () => void): void {
  disposers.push(dispose);
}

export function teardownPanel(): void {
  for (const dispose of disposers.splice(0)) {
    try {
      dispose();
    } catch {
      // Nothing to recover: the node is going away regardless, and the only
      // thing that matters is that the next disposer still runs.
    }
  }
}
