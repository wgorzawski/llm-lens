<script setup lang="ts">
const { theme, accent, density, ligatures, apply } = useAppearance();
const staticDemo = useRuntimeConfig().public.staticDemo === true;
useHead({
  htmlAttrs: { "data-theme": theme },
  // the static demo's banner sits above the app shell, which is 100vh minus this height
  style: staticDemo ? [{ textContent: ":root { --static-demo-banner-h: 30px; }" }] : [],
});

// The only place that applies appearance: useAppearance() is called from many
// components and must not add watchers or media listeners of its own.
watch([theme, accent, density, ligatures], apply);
const onSchemeChange = () => {
  if (theme.value === "auto") apply();
};
let colorScheme: MediaQueryList | undefined;
onMounted(() => {
  apply();
  colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
  colorScheme.addEventListener("change", onSchemeChange);
});
onBeforeUnmount(() => colorScheme?.removeEventListener("change", onSchemeChange));
</script>

<template>
  <StaticDemoBanner v-if="staticDemo" />
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <AppToaster />
</template>
