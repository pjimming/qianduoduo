<script setup lang="ts">
import { ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import ThemeToggle from '@/components/ThemeToggle.vue'

defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const route = useRoute()
const expanded = ref(true)

function closeMenu(): void {
  emit('close')
}

watch(() => route.fullPath, () => { expanded.value = true })
</script>

<template>
  <aside class="sidebar" :class="{ 'is-open': open }" aria-label="模块导航">
    <div class="sidebar-head">
      <RouterLink class="brand" to="/" aria-label="钱多多首页" @click="closeMenu">
        <span class="brand-mark">钱</span>
        <span class="brand-copy">
          <strong>钱多多</strong>
          <small>个人投资工作台</small>
        </span>
      </RouterLink>
      <button class="sidebar-close" type="button" aria-label="关闭菜单" @click="closeMenu">
        ×
      </button>
    </div>

    <nav class="sidebar-nav" aria-label="主导航">
      <section
        class="nav-group"
        :class="{ 'is-collapsed': !expanded }"
      >
        <button
          class="nav-group-toggle is-active"
          type="button"
          :aria-expanded="expanded"
          aria-controls="nav-group-investment"
          @click="expanded = !expanded"
        >
          <span class="nav-group-icon">
            <svg class="nav-icon" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M3.5 15.5 8 11l3 2.5 5-6"></path>
              <path d="M12.5 7.5H16v3.5"></path>
            </svg>
          </span>
          <span class="nav-group-copy">
            <span class="nav-group-head">
              <strong>投资</strong>
              <span class="nav-group-en">INVEST</span>
            </span>
            <small>产业链与公司研究</small>
          </span>
          <span class="nav-group-chevron" aria-hidden="true">⌄</span>
        </button>
        <div
          v-show="expanded"
          id="nav-group-investment"
          class="nav-group-items"
        >
          <RouterLink
            class="sidebar-link"
            to="/investment/briefs"
            active-class="is-active"
            @click="closeMenu"
          >
            <span class="sidebar-icon">
              <svg class="nav-icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M4 3.5h12v13H4z"></path>
                <path d="M6.5 7h7M6.5 10h7M6.5 13h4.5"></path>
                <path d="M4 6h12"></path>
              </svg>
            </span>
            <span class="sidebar-link-copy">
              <strong>每日简报</strong>
              <small>早盘 · 午盘 · 收盘</small>
            </span>
          </RouterLink>
          <RouterLink
            class="sidebar-link"
            to="/investment/stock-strength"
            active-class="is-active"
            @click="closeMenu"
          >
            <span class="sidebar-icon">
              <svg class="nav-icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M3 16.5h14M5 13V9m5 4V6m5 7V3"></path>
              </svg>
            </span>
            <span class="sidebar-link-copy">
              <strong>主线与强势股</strong>
              <small>板块排行 · 个股变化</small>
            </span>
          </RouterLink>
          <RouterLink
            class="sidebar-link"
            to="/investment/trading-manual"
            active-class="is-active"
            @click="closeMenu"
          >
            <span class="sidebar-icon">
              <svg class="nav-icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 5Q6 3 2 4v12q4-1 8 1 4-2 8-1V4q-4-1-8 1v12"></path>
                <path d="M5 8h2m-2 3h2m6-3h2m-2 3h2"></path>
              </svg>
            </span>
            <span class="sidebar-link-copy">
              <strong>交易手册</strong>
              <small>交易规则 · 仓位管理</small>
            </span>
          </RouterLink>
          <RouterLink
            class="sidebar-link"
            to="/investment/scoring"
            active-class="is-active"
            @click="closeMenu"
          >
            <span class="sidebar-icon">
              <svg class="nav-icon" viewBox="0 0 20 20" aria-hidden="true">
                <rect x="3.5" y="2" width="13" height="16" rx="2"></rect>
                <path d="M6.5 6h7M6.5 10H7m3 0h.5m3 0h.1M6.5 14H7m3 0h.5m3 0h.1"></path>
              </svg>
            </span>
            <span class="sidebar-link-copy">
              <strong>选股</strong>
              <small>B1 快照 · 形态评分</small>
            </span>
          </RouterLink>
          <RouterLink
            class="sidebar-link"
            to="/investment/tech-map"
            active-class="is-active"
            @click="closeMenu"
          >
            <span class="sidebar-icon">
              <svg class="nav-icon" viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="10" cy="4.5" r="1.6"></circle>
                <circle cx="4.8" cy="14.8" r="1.6"></circle>
                <circle cx="15.2" cy="14.8" r="1.6"></circle>
                <path d="M9.1 5.9 5.7 13.4M10.9 5.9l3.4 7.5M6.4 14.8h7.2"></path>
              </svg>
            </span>
            <span class="sidebar-link-copy">
              <strong>科技全景图</strong>
              <small>A股产业链分层地图</small>
            </span>
          </RouterLink>
          <RouterLink
            class="sidebar-link"
            to="/investment/research"
            active-class="is-active"
            @click="closeMenu"
          >
            <span class="sidebar-icon">
              <svg class="nav-icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M5 3.5h7l3 3v10H5z"></path>
                <path d="M12 3.5v3h3"></path>
                <path d="M7.5 10h5M7.5 12.5h3.8"></path>
              </svg>
            </span>
            <span class="sidebar-link-copy">
              <strong>调研报告</strong>
              <small>个股 · 产业链 · 板块</small>
            </span>
          </RouterLink>
        </div>
      </section>
    </nav>

    <div class="sidebar-appearance">
      <span class="sidebar-appearance-label">外观</span>
      <ThemeToggle />
    </div>
  </aside>
</template>
