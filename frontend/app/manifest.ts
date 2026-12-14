import type { MetadataRoute } from 'next';

// Permite "Adicionar à Tela de Início" no iPhone: o JARVIS abre em tela cheia, como um app.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'JARVIS',
    short_name: 'JARVIS',
    description: 'Seu assistente JARVIS no iPhone, ligado ao computador.',
    start_url: '/mobile',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#05070f',
    theme_color: '#05070f',
    lang: 'pt-BR',
    icons: [
      { src: '/jarvis-icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/jarvis-icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/jarvis-icon-180.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
    ],
  };
}
