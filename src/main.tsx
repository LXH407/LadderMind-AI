import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { bootstrapStore } from './store';

import './styles/tokens.css';
import './styles/reset.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './features/ladder/ladder.css';
import './features/simulation/simulation.css';
import './features/variables/variables.css';
// copilot.css / remote.css 由各自的按需 chunk 引入：不进首屏 CSS 预算
// （顶栏常驻用到的少量样式已挪到 styles/layout.css）

bootstrapStore();

const container = document.getElementById('root');
if (!container) {
  throw new Error('缺少 #root 挂载节点');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
