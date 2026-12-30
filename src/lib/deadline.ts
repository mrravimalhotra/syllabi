/**
 * The work's result, or null if it isn't done by the deadline: the answer is then saved without it. The work goes on
 * unseen and its result (or failure) is dropped.
 */
export async function byDeadline<T>(work: Promise<T>, deadline: number): Promise<T | null> {
  work.catch(() => {});
  const left = deadline - Date.now();
  if (left <= 0) return null;
  if (!Number.isFinite(left)) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), left)))]);
  } finally {
    clearTimeout(timer);
  }
}
