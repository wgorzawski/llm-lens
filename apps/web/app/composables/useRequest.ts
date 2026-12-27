import { ref } from "vue";
import { getErrorMessage } from "../utils/error";

export function useRequest() {
  const pending = ref(false);
  const error = ref<string | null>(null);
  let sequence = 0;

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    // Only the latest call's outcome applies: a request that finishes after a
    // newer one started is stale (typing "ab" then "abc" must not apply the
    // "ab" result under the "abc" query), and the spinner is owned by the
    // newest call alone (#101).
    const id = ++sequence;
    pending.value = true;
    error.value = null;
    try {
      const result = await fn();
      if (id !== sequence) return undefined;
      return result;
    } catch (err) {
      if (id === sequence) error.value = getErrorMessage(err);
      return undefined;
    } finally {
      if (id === sequence) pending.value = false;
    }
  }

  return { pending, error, run };
}
