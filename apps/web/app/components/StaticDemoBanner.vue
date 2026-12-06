<script setup lang="ts">
// Shown on every page of the static demo (GitHub Pages): the data is a copy kept in this
// browser, and Reset starts over from the original demo data.
const config = useRuntimeConfig();
const target = apiTargetFor(config);
const { token } = useAuth();

async function reset() {
  if (!window.confirm("Reset the demo? Everything you changed in this browser is thrown away.")) return;
  await resetStaticDemoData(target);
  token.value = null;
  window.location.assign(`${config.app.baseURL}login`);
}
</script>

<template>
  <div class="static-demo-banner" role="status">
    <span class="sdb-tag">Static demo</span>
    <span>— data lives in your browser</span>
    <span class="sdb-sep">·</span>
    <button type="button" class="sdb-reset" @click="reset">Reset</button>
  </div>
</template>

<style scoped>
/* Takes its height from --static-demo-banner-h, which the app shell subtracts from 100vh */
.static-demo-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: var(--static-demo-banner-h);
  border-bottom: 1px solid var(--border-1);
  background: var(--bg-0);
  color: var(--text-2);
  font-family: var(--font-sans);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
}
.sdb-tag {
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--accent-bg);
  color: var(--accent);
  font-weight: 600;
}
.sdb-sep { color: var(--text-3); }
.sdb-reset {
  padding: 3px 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-0);
  font: inherit;
  font-weight: 500;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.sdb-reset:hover { background: var(--bg-3); }
</style>
