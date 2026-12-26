import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return { ...savedPosition, behavior: 'instant' }
    if (to.hash && (to.hash !== from.hash || to.query.section !== from.query.section || to.name !== from.name)) {
      return { el: to.hash, top: 88, behavior: 'smooth' }
    }
    if (
      to.name === from.name &&
      to.query.section === from.query.section &&
      to.query.view === from.query.view
    ) {
      return false
    }
    return { top: 0, behavior: 'instant' }
  },
  routes: [
    {
      path: '/',
      redirect: { name: 'investment-briefs' },
    },
    {
      path: '/investment',
      redirect: { name: 'investment-research' },
    },
    {
      path: '/investment/research',
      name: 'investment-research',
      component: () => import('@/views/InvestmentResearchView.vue'),
      meta: {
        module: 'investment',
        title: '投资 · 股票调研报告库 · 钱多多',
      },
    },
    {
      path: '/investment/briefs',
      name: 'investment-briefs',
      component: () => import('@/views/InvestmentBriefsView.vue'),
      meta: {
        module: 'investment',
        title: '投资 · 每日市场简报 · 钱多多',
      },
    },
    {
      path: '/investment/stock-strength',
      name: 'investment-stock-strength',
      component: () => import('@/views/StockStrengthView.vue'),
      meta: {
        module: 'investment',
        title: '投资 · 主线板块与强势股 · 钱多多',
      },
    },
    {
      path: '/investment/trading-manual',
      name: 'investment-trading-manual',
      component: () => import('@/views/TradingManualView.vue'),
      meta: {
        module: 'investment',
        title: '投资 · 交易手册 · 钱多多',
      },
    },
    {
      path: '/investment/scoring',
      name: 'investment-scoring',
      component: () => import('@/views/InvestmentScoringView.vue'),
      meta: {
        module: 'investment',
        title: '投资 · 选股 · 钱多多',
      },
    },
    {
      path: '/investment/research/:slug',
      name: 'investment-report',
      component: () => import('@/views/InvestmentReportView.vue'),
      meta: {
        module: 'investment',
        title: '投资 · 股票调研报告 · 钱多多',
        hideBackToTop: true,
      },
    },
    {
      path: '/investment/tech-map',
      name: 'investment-tech-map',
      component: () => import('@/views/InvestmentTechMapView.vue'),
      meta: {
        module: 'investment',
        title: '投资 · A股科技图谱 · 钱多多',
      },
    },
    {
      path: '/research/tech-map',
      redirect: (to) => ({
        name: 'investment-tech-map',
        query: to.query,
      }),
    },
    { path: '/:pathMatch(.*)*', redirect: { name: 'investment-briefs', query: {}, hash: '' } },
  ],
})

router.afterEach((to) => {
  if (to.name !== 'investment-briefs' && typeof to.meta.title === 'string') {
    document.title = to.meta.title
  }
})

export default router
