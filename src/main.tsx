import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

const rootEl = document.getElementById('root');

if (rootEl) {
  try {
    createRoot(rootEl).render(
      <StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </StrictMode>
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    rootEl.textContent = '';
    const wrapper = document.createElement('div');
    wrapper.className = 'flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900';
    const card = document.createElement('div');
    card.className = 'w-full max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-sm space-y-3';
    const title = document.createElement('h1');
    title.className = 'text-base font-bold text-slate-900';
    title.textContent = 'ไม่สามารถเปิดหน้าเว็บได้ชั่วคราว';
    const detail = document.createElement('p');
    detail.className = 'rounded-lg bg-slate-50 p-3 font-mono text-xs text-slate-700 break-words';
    detail.textContent = msg;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'inline-flex h-9 items-center rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800';
    btn.textContent = 'โหลดหน้าเว็บใหม่';
    btn.onclick = () => window.location.reload();
    card.append(title, detail, btn);
    wrapper.appendChild(card);
    rootEl.appendChild(wrapper);
  }
}
