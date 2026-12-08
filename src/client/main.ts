import './ui/style.css';
const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
if (new URLSearchParams(location.search).has('bench')) import('./bench').then((m) => m.bench(canvas));
