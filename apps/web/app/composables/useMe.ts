export interface Me {
  id: string;
  email: string;
  org: string;
  plan: string;
  displayName: string;
  handle: string | null;
  timezone: string;
  locale: string;
  dateFormat: string;
  preferences: Record<string, unknown>;
  totpEnabled: boolean;
  avatarUrl: string | null;
  isInstanceAdmin?: boolean;
}

export interface ProfileUpdate {
  displayName?: string;
  handle?: string;
  timezone?: string;
  locale?: string;
  dateFormat?: string;
}

export function useMe() {
  const { apiFetch } = useApiFetch();
  const { token } = useAuth();

  const me = useState<Me | null>("me", () => null);
  const { pending, run } = useRequest();

  async function fetchMe() {
    if (!token.value) return;
    me.value = (await run(() => apiFetch<Me>("/users/me"))) ?? null;
  }

  async function updateProfile(update: ProfileUpdate): Promise<Me> {
    const updated = await apiFetch<Me>("/users/me", { method: "PATCH", body: update });
    me.value = { ...me.value, ...updated } as Me;
    return updated;
  }

  async function updatePassword(currentPassword: string, newPassword: string): Promise<void> {
    await apiFetch("/users/me/password", { method: "PATCH", body: { currentPassword, newPassword } });
  }

  async function updatePreferences(preferences: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await apiFetch<{ preferences: Record<string, unknown> }>("/users/me/preferences", {
      method: "PATCH",
      body: preferences,
    });
    if (me.value) me.value.preferences = res.preferences;
    return res.preferences;
  }

  async function changeEmail(email: string, password: string): Promise<Me> {
    const updated = await apiFetch<Me>("/users/me/email", { method: "PATCH", body: { email, password } });
    me.value = { ...me.value, ...updated } as Me;
    return updated;
  }

  async function uploadAvatar(file: File): Promise<string> {
    const form = new FormData();
    form.append("file", file);
    const res = await apiFetch<{ avatarUrl: string }>("/users/me/avatar", { method: "POST", body: form });
    if (me.value) me.value.avatarUrl = res.avatarUrl;
    return res.avatarUrl;
  }

  async function removeAvatar(): Promise<void> {
    await apiFetch("/users/me/avatar", { method: "DELETE" });
    if (me.value) me.value.avatarUrl = null;
  }

  return { me, pending, fetchMe, updateProfile, updatePassword, updatePreferences, changeEmail, uploadAvatar, removeAvatar };
}
