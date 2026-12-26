<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import AppSidebar from '@/components/AppSidebar.vue'
import BackToTop from '@/components/BackToTop.vue'
import ThemeToggle from '@/components/ThemeToggle.vue'

const route = useRoute()
const showBackToTop = computed(() => route.meta.hideBackToTop !== true)
const sidebarOpen = ref(false)

watch(
  () => route.fullPath,
  () => {
    sidebarOpen.value = false
  },
)
</script>

<template>
  <div class="paper-glow" aria-hidden="true"></div>
  <div class="app-layout">
    <AppSidebar :open="sidebarOpen" @close="sidebarOpen = false" />
    <button
      v-if="sidebarOpen"
      class="sidebar-scrim"
      type="button"
      aria-label="关闭菜单"
      @click="sidebarOpen = false"
    ></button>

    <div class="app-main is-research-main">
      <header class="mobile-topbar">
        <button
          class="mobile-menu-button"
          type="button"
          aria-label="打开左侧菜单"
          @click="sidebarOpen = true"
        >
          <span></span>
          <span></span>
          <span></span>
        </button>
        <RouterLink class="mobile-brand" to="/">
          <span class="mobile-brand-mark">钱</span>
          <strong>钱多多</strong>
        </RouterLink>
        <span class="mobile-module">投资</span>
        <ThemeToggle compact />
      </header>

      <main class="research-main">
        <router-view />
      </main>

      <footer class="footer research-footer">
        <p>投资资料不代表当前行情，不构成投资建议。</p>
        <p class="footer-meta">每日市场简报 · 主线与强势股 · 交易手册 · 选股 · 股票调研报告 · A股科技图谱 · 资料按原日期归档</p>
      </footer>
    </div>
  </div>
  <BackToTop v-if="showBackToTop" />
</template>

<style scoped>
.footer {
  position: relative;
}
</style>
