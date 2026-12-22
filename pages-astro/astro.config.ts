import { defineConfig } from 'astro/config'
import cloudflare from '@astrojs/cloudflare'
import react from '@astrojs/react'
import tailwindcss from '@tailwindcss/vite'

// 設計は astro_design.md を参照
export default defineConfig({
  // site は設定しない。絶対 URL は環境ごとの HOST（cloudflare.config.ts の env）から作る（src/lib/site.ts）。
  // ここに本番の URL を書くと、staging でも Astro.site が本番を指してしまう
  // 全ルートをリクエスト時に描画する。静的にするページだけ個別に prerender = true を付ける
  output: 'server',
  // 末尾のスラッシュは付けない形に揃える（/illust/detail/{id}/ → /illust/detail/{id} へ 301）。
  // エッジのキャッシュのエントリが表記揺れで分かれないようにし、URL からイラストの ID を読む island（islands/IllustDrawer.tsx）の判定とも揃える。
  // リダイレクトを行うハンドラは src/worker.ts で明示的に載せる（middleware() / pages() には含まれない）
  trailingSlash: 'never',
  adapter: cloudflare({
    // astro:assets の画像最適化は使わない（/cdn-cgi/image/ の URL を自前で組み立てる）。
    // 既定の 'cloudflare-binding' はアダプタが IMAGES という名前の Images binding を注入し、R2 の IMAGES と衝突する
    imageService: 'passthrough',
  }),
  // セッションは使わない（SESSION 用の KV を作らせない。Set-Cookie を返すとキャッシュされなくなる）
  session: false,
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    ssr: {
      optimizeDeps: {
        // 開発サーバーが最初のリクエストの途中で依存を最適化し直すと、React が二重に読み込まれて Island の描画が失敗する。
        // 起動時に最適化を済ませておく
        include: [
          // @astrojs/internal-helpers が持つ picomatch は CommonJS で、最適化を通さないと workerd で `require is not defined` になり、開発サーバーが起動しない
          '@astrojs/internal-helpers > picomatch',
          '@anthropic-ai/sdk',
          '@lucide/astro',
          'lucide-react',
          '@radix-ui/react-dialog',
          '@radix-ui/react-popover',
          '@radix-ui/react-select',
          '@radix-ui/react-slider',
          '@radix-ui/react-switch',
          'swiper/react',
          'swiper/modules',
          'vaul',
        ],
      },
    },
  },
})
