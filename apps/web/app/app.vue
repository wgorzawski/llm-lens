<script setup lang="ts">
const { theme, accent, density, ligatures, apply } = useAppearance();
useHead({ htmlAttrs: { "data-theme": theme } });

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
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <AppToaster />
</template>
