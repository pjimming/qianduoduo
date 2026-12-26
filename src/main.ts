import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { initializeTheme } from './composables/useTheme'
import './styles/tokens.css'
import './styles/layout.css'
import './styles/controls.css'
import './styles/readability.css'
import './styles/research.css'
import './styles/report.css'
import './styles/theme.css'

initializeTheme()
createApp(App).use(router).mount('#app')
