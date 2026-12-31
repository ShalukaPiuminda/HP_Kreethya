/** Data a full-page form needs before it can open (stock, customers...). See createFormOptions. */
export interface FormOptions<T> {
  /** The last loaded copy, if any. */
  saved: () => T | null;
  /** Loads a fresh copy. With `join`, a request that is already running is used instead of starting another. */
  load: (settings?: { join?: boolean }) => Promise<T | null>;
  /** Drops the copy. A request already running is not kept either. */
  clear: () => void;
}

const all: FormOptions<unknown>[] = [];

/**
 * Shared copy of a form's data. It is slow to build and the list page loads it anyway, so the form page
 * opens from this copy and refreshes it behind the form. Kept in memory only: switching branch or
 * signing out reloads the app and clears it.
 */
export function createFormOptions<T>(fetchFresh: () => Promise<T | null>): FormOptions<T> {
  let copy: T | null = null;
  let latest: Promise<T | null> | null = null;

  const options: FormOptions<T> = {
    saved: () => copy,
    clear: () => {
      copy = null;
      latest = null;
    },
    load: ({ join = false } = {}) => {
      if (join && latest) return latest;

      const request: Promise<T | null> = fetchFresh().then(
        (fresh) => {
          // An older or cleared request must not replace newer data.
          if (latest === request) {
            copy = fresh;
            latest = null;
          }
          return fresh;
        },
        (error) => {
          if (latest === request) latest = null;
          throw error;
        },
      );
      latest = request;
      return request;
    },
  };
  all.push(options);
  return options;
}

/** After a save that moved stock or balances: no form may open from an old copy. */
export function clearAllFormOptions() {
  all.forEach((options) => options.clear());
}

/** Hands what a form page saved to the list it returns to, which reads it once. */
export function createFormResult<T>() {
  let pending: T | null = null;
  return {
    /** Call just before navigating back to the list. */
    set: (result: T) => {
      pending = result;
      clearAllFormOptions();
    },
    /** Returns the result once, then forgets it. */
    take: (): T | null => {
      const result = pending;
      pending = null;
      return result;
    },
  };
}
