// Landing pública de CRM Lead (crmlead.app): HTML estático, sin JavaScript en el cliente.
// La app vive en app.crmlead.app (otro sitio de Firebase Hosting).
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://crmlead.app',
  trailingSlash: 'ignore',
  // Un solo archivo de CSS pequeño: va dentro del HTML y no bloquea el primer pintado.
  build: { inlineStylesheets: 'always' },
  i18n: {
    defaultLocale: 'es',
    locales: ['es', 'en'],
    routing: { prefixDefaultLocale: false },
  },
  integrations: [
    sitemap({
      // Mismos códigos que los hreflang del <head> (es, en), para no dar dos señales distintas.
      i18n: { defaultLocale: 'es', locales: { es: 'es', en: 'en' } },
    }),
  ],
});
